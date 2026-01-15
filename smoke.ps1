$ErrorActionPreference = "Stop"

$API_BASE = $env:API_BASE
if (-not $API_BASE) { $API_BASE = "http://127.0.0.1:5000" }

$WORKER_BASE = $env:WORKER_BASE
if (-not $WORKER_BASE) { $WORKER_BASE = "http://127.0.0.1:5001" }

function HttpJson([string]$method, [string]$url, [hashtable]$headers = $null, $bodyObj = $null) {
  $args = @("-sS", "-X", $method, $url)

  if ($headers) {
    foreach ($k in $headers.Keys) {
      $args += @("-H", "$($k): $($headers[$k])")
    }
  }

  if ($null -ne $bodyObj) {
    $args += @("-H", "Content-Type: application/json")
    $json = ($bodyObj | ConvertTo-Json -Depth 20 -Compress)
    $args += @("--data-raw", $json)
  }

  $out = & curl.exe @args
  if ($LASTEXITCODE -ne 0) {
    throw "curl failed (exit=$LASTEXITCODE) for $method $url"
  }
  if (-not $out) { return $null }
  try {
    return ($out | ConvertFrom-Json)
  } catch {
    throw "Failed to parse JSON from $method $url. Raw response: $out"
  }
}

function Wait-ForOk([string]$url, [int]$timeoutSeconds = 60) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $res = HttpJson "GET" $url
      if ($res -and $res.status -eq "ok") { return $true }
    } catch {
      # ignore and retry
    }
    Start-Sleep -Seconds 1
  }
  return $false
}

Write-Host "Checking health endpoints..."
$apiOk = Wait-ForOk "$API_BASE/health" 60
$workerOk = Wait-ForOk "$WORKER_BASE/health" 60
if (-not $apiOk -or -not $workerOk) {
  throw "API/Worker not reachable. Did you run: docker compose up -d --build ?"
}
HttpJson "GET" "$API_BASE/health" | Out-Host
HttpJson "GET" "$WORKER_BASE/health" | Out-Host

Write-Host "`nCreating PA request..."
$create = HttpJson "POST" "$API_BASE/v1/pa-requests"
$RID = $create.id
if (-not $RID) { throw "Failed to create PA request (no id returned)" }
Write-Host "requestId=$RID"

$docText = @"
Dx: osteoarthritis
PT tried
X-ray shows joint space narrowing
Impacts ADLs
"@

Write-Host "`nUploading document (first time)..."
$upload1 = HttpJson "POST" "$API_BASE/v1/pa-requests/$RID/documents" @{ "Idempotency-Key" = "idem-1" } @{ text = $docText }
$docId1 = $upload1.document_id
Write-Host "documentId=$docId1"

Write-Host "`nUploading document again with same Idempotency-Key (should dedupe)..."
$upload2 = HttpJson "POST" "$API_BASE/v1/pa-requests/$RID/documents" @{ "Idempotency-Key" = "idem-1" } @{ text = $docText }
$docId2 = $upload2.document_id
Write-Host "documentId(second)=$docId2  deduped=$($upload2.deduped)"

Write-Host "`nFetching PA request (should include evidence_pack once processed)..."
Write-Host "Polling up to 30s for evidence_pack..."
$deadline = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $deadline) {
  $req = HttpJson "GET" "$API_BASE/v1/pa-requests/$RID"
  if ($req -and $req.evidence_pack) {
    Write-Host "Found evidence_pack. decision=$($req.evidence_pack.decision)"
    $req | Out-Host
    break
  }
  Start-Sleep -Seconds 1
}

Write-Host "`nListing audit events..."
HttpJson "GET" "$API_BASE/v1/audit?request_id=$RID" | Out-Host

$dlqText = @"
SIMULATE_OCR_TIMEOUT
Dx: osteoarthritis
PT tried
X-ray shows joint space narrowing
Impacts ADLs
"@

Write-Host "`nUploading document that triggers OCR timeout (to exercise retries/DLQ)..."
$uploadDlq = HttpJson "POST" "$API_BASE/v1/pa-requests/$RID/documents" @{ "Idempotency-Key" = "idem-dlq-1" } @{ text = $dlqText }
$dlqDocId = $uploadDlq.document_id
Write-Host "dlqDocumentId=$dlqDocId"

Write-Host "`nPolling audit log for JOB_DLQ(stage=ocr) (up to 30s)..."
$deadline = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $deadline) {
  $audit = HttpJson "GET" "$API_BASE/v1/audit?request_id=$RID"
  $hasDlq = $false
  if ($audit -and $audit.events) {
    foreach ($e in $audit.events) {
      if ($e.event_type -eq "JOB_DLQ" -and $e.event_body -and $e.event_body.stage -eq "ocr") { $hasDlq = $true; break }
    }
  }
  if ($hasDlq) {
    Write-Host "Found JOB_DLQ(stage=ocr) event."
    $audit | Out-Host
    break
  }
  Start-Sleep -Seconds 1
}

Write-Host "`nUploading document that triggers EXTRACT rate-limit (to exercise retries/DLQ)..."
$extractDlqText = @"
SIMULATE_EXTRACT_RATE_LIMIT_ALWAYS
Dx: osteoarthritis
PT tried
X-ray shows joint space narrowing
Impacts ADLs
"@
$uploadExtractDlq = HttpJson "POST" "$API_BASE/v1/pa-requests/$RID/documents" @{ "Idempotency-Key" = "idem-extract-dlq-1" } @{ text = $extractDlqText }
Write-Host "extractDlqDocumentId=$($uploadExtractDlq.document_id)"

Write-Host "`nPolling audit log for JOB_DLQ(stage=extract) (up to 30s)..."
$deadline = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $deadline) {
  $audit = HttpJson "GET" "$API_BASE/v1/audit?request_id=$RID"
  $hasDlq = $false
  if ($audit -and $audit.events) {
    foreach ($e in $audit.events) {
      if ($e.event_type -eq "JOB_DLQ" -and $e.event_body -and $e.event_body.stage -eq "extract") { $hasDlq = $true; break }
    }
  }
  if ($hasDlq) {
    Write-Host "Found JOB_DLQ(stage=extract) event."
    $audit | Out-Host
    break
  }
  Start-Sleep -Seconds 1
}

Write-Host "`nDone."

