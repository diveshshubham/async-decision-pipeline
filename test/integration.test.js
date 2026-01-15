const test = require("node:test");
const assert = require("node:assert/strict");
const { Client } = require("pg");
const { dockerCompose, sleep } = require("./helpers");

const API_BASE = process.env.API_BASE ?? "http://127.0.0.1:5000";
const WORKER_BASE = process.env.WORKER_BASE ?? "http://127.0.0.1:5001";

async function pgClient() {
  const c = new Client({
    host: process.env.PGHOST ?? "localhost",
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? "basys",
    password: process.env.PGPASSWORD ?? "basys",
    database: process.env.PGDATABASE ?? "basys_pa",
  });
  await c.connect();
  return c;
}

async function httpJson(method, url, { headers, body } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(headers ?? {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  return { status: res.status, json };
}

async function pollUntil(fn, { timeoutMs = 30000, intervalMs = 1000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await sleep(intervalMs);
  }
  return null;
}

test.before(async () => {
  await dockerCompose(["up", "-d", "--build"]);

  // Wait for API to be ready (compose returns before app is listening).
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${API_BASE}/health`);
      if (res.ok) return;
    } catch {
      // ignore
    }
    await sleep(500);
  }
  throw new Error("API did not become ready in time");
});

test.after(async () => {
  // Keep cleanup simple; comment out if you want to keep stack running.
  await dockerCompose(["down"]);
});

test("health: API and worker return ok", async () => {
  const api = await httpJson("GET", `${API_BASE}/health`);
  assert.equal(api.status, 200);
  assert.equal(api.json.status, "ok");

  const worker = await httpJson("GET", `${WORKER_BASE}/health`);
  assert.equal(worker.status, 200);
  assert.equal(worker.json.status, "ok");
});

test("validation: upload requires Idempotency-Key and body.text", async () => {
  const create = await httpJson("POST", `${API_BASE}/v1/pa-requests`);
  assert.equal(create.status, 201);
  const requestId = create.json.id;

  const missingHeader = await httpJson("POST", `${API_BASE}/v1/pa-requests/${requestId}/documents`, {
    body: { text: "Dx: osteoarthritis" },
  });
  assert.equal(missingHeader.status, 400);

  const missingBody = await httpJson("POST", `${API_BASE}/v1/pa-requests/${requestId}/documents`, {
    headers: { "Idempotency-Key": "idem-missing-text" },
    body: {},
  });
  assert.equal(missingBody.status, 400);
});

test("validation: audit requires request_id", async () => {
  const res = await httpJson("GET", `${API_BASE}/v1/audit`);
  assert.equal(res.status, 400);
});

test("evidence pack: APPROVE is produced and returned by GET /pa-requests/:id", async () => {
  const create = await httpJson("POST", `${API_BASE}/v1/pa-requests`);
  assert.equal(create.status, 201);
  const requestId = create.json.id;

  const docText = "Dx: osteoarthritis\nPT tried\nX-ray shows joint space narrowing\nImpacts ADLs";
  const upload = await httpJson("POST", `${API_BASE}/v1/pa-requests/${requestId}/documents`, {
    headers: { "Idempotency-Key": "idem-approve-1" },
    body: { text: docText },
  });
  assert.equal(upload.status, 201);

  const got = await pollUntil(
    async () => {
      const r = await httpJson("GET", `${API_BASE}/v1/pa-requests/${requestId}`);
      if (r.status !== 200) return null;
      return r.json && r.json.evidence_pack ? r.json : null;
    },
    { timeoutMs: 30000, intervalMs: 1000 },
  );

  assert.ok(got, "Timed out waiting for evidence_pack");
  assert.equal(got.evidence_pack.decision, "APPROVE");
  assert.deepEqual(got.evidence_pack.missing_fields ?? [], []);
});

test("evidence pack: NEEDS_MORE_INFO when conservative therapy missing", async () => {
  const create = await httpJson("POST", `${API_BASE}/v1/pa-requests`);
  assert.equal(create.status, 201);
  const requestId = create.json.id;

  // No PT/NSAIDs mentioned -> should be missing conservative_therapy_attempted
  const docText = "Dx: osteoarthritis\nX-ray shows joint space narrowing\nImpacts ADLs";
  const upload = await httpJson("POST", `${API_BASE}/v1/pa-requests/${requestId}/documents`, {
    headers: { "Idempotency-Key": "idem-nmi-1" },
    body: { text: docText },
  });
  assert.equal(upload.status, 201);

  const got = await pollUntil(
    async () => {
      const r = await httpJson("GET", `${API_BASE}/v1/pa-requests/${requestId}`);
      if (r.status !== 200) return null;
      return r.json && r.json.evidence_pack ? r.json : null;
    },
    { timeoutMs: 30000, intervalMs: 1000 },
  );

  assert.ok(got, "Timed out waiting for evidence_pack");
  assert.equal(got.evidence_pack.decision, "NEEDS_MORE_INFO");
  assert.ok(
    (got.evidence_pack.missing_fields ?? []).includes("conservative_therapy_attempted"),
    "Expected missing_fields to include conservative_therapy_attempted",
  );
});

test("idempotency: duplicate upload creates one document + one job", async () => {
  const create = await httpJson("POST", `${API_BASE}/v1/pa-requests`);
  assert.equal(create.status, 201);
  const requestId = create.json.id;

  const docText = "Dx: osteoarthritis\nPT tried\nX-ray shows joint space narrowing\nImpacts ADLs";

  const first = await httpJson("POST", `${API_BASE}/v1/pa-requests/${requestId}/documents`, {
    headers: { "Idempotency-Key": "idem-1" },
    body: { text: docText },
  });
  assert.equal(first.status, 201);
  const docId1 = first.json.document_id;

  const second = await httpJson("POST", `${API_BASE}/v1/pa-requests/${requestId}/documents`, {
    headers: { "Idempotency-Key": "idem-1" },
    body: { text: docText },
  });
  assert.equal(second.status, 201);
  assert.equal(second.json.document_id, docId1);
  assert.equal(second.json.deduped, true);

  const pg = await pgClient();
  try {
    const docs = await pg.query("SELECT COUNT(*)::int AS c FROM phi.documents WHERE request_id = $1", [
      requestId,
    ]);
    assert.equal(docs.rows[0].c, 1);

    const jobs = await pg.query(
      "SELECT COUNT(*)::int AS c FROM core.jobs WHERE request_id = $1 AND name = 'DocumentUploaded'",
      [requestId],
    );
    assert.equal(jobs.rows[0].c, 1);
  } finally {
    await pg.end();
  }
});

test("retry -> DLQ: OCR timeout exhausts retries and writes JOB_DLQ audit event", async () => {
  const create = await httpJson("POST", `${API_BASE}/v1/pa-requests`);
  assert.equal(create.status, 201);
  const requestId = create.json.id;

  // Triggers the worker OCR test hook (forces timeout without logging text).
  const docText =
    "SIMULATE_OCR_TIMEOUT\nDx: osteoarthritis\nPT tried\nX-ray shows joint space narrowing\nImpacts ADLs";

  const upload = await httpJson("POST", `${API_BASE}/v1/pa-requests/${requestId}/documents`, {
    headers: { "Idempotency-Key": "idem-dlq-1" },
    body: { text: docText },
  });
  assert.equal(upload.status, 201);

  const pg = await pgClient();
  try {
    const deadline = Date.now() + 30000;
    let dlqCount = 0;
    while (Date.now() < deadline) {
      const dlq = await pg.query(
        "SELECT COUNT(*)::int AS c FROM core.audit_events WHERE request_id = $1 AND event_type = 'JOB_DLQ'",
        [requestId],
      );
      dlqCount = dlq.rows[0].c;
      if (dlqCount > 0) break;
      await sleep(1000);
    }

    assert.ok(dlqCount > 0, "Expected JOB_DLQ audit event after retries");

    const packs = await pg.query("SELECT COUNT(*)::int AS c FROM phi.evidence_packs WHERE request_id = $1", [
      requestId,
    ]);
    assert.equal(packs.rows[0].c, 0);
  } finally {
    await pg.end();
  }
});

test("retry -> DLQ: EXTRACT rate limit writes JOB_DLQ with stage=extract", async () => {
  const create = await httpJson("POST", `${API_BASE}/v1/pa-requests`);
  assert.equal(create.status, 201);
  const requestId = create.json.id;

  // Triggers EXTRACT stage retry->DLQ hook.
  const docText =
    "SIMULATE_EXTRACT_RATE_LIMIT_ALWAYS\nDx: osteoarthritis\nPT tried\nX-ray shows joint space narrowing\nImpacts ADLs";

  const upload = await httpJson("POST", `${API_BASE}/v1/pa-requests/${requestId}/documents`, {
    headers: { "Idempotency-Key": "idem-extract-dlq-1" },
    body: { text: docText },
  });
  assert.equal(upload.status, 201);

  const got = await pollUntil(
    async () => {
      const r = await httpJson("GET", `${API_BASE}/v1/audit?request_id=${requestId}`);
      if (r.status !== 200) return null;
      const events = r.json?.events ?? [];
      const dlq = events.find((e) => e.event_type === "JOB_DLQ" && e.event_body?.stage === "extract");
      return dlq ?? null;
    },
    { timeoutMs: 30000, intervalMs: 1000 },
  );

  assert.ok(got, "Timed out waiting for JOB_DLQ(stage=extract)");
  assert.equal(got.event_body.stage, "extract");
  assert.ok(
    String(got.event_body.error_message ?? "").toLowerCase().includes("rate limit"),
    "Expected JOB_DLQ error_message to mention rate limit",
  );
});

