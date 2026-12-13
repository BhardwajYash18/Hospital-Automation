import { useEffect, useMemo, useState } from "react";
import { Activity, Upload } from "lucide-react";
import {
  fetchRegisteredAssetIds,
  fetchRegisteredMetricNames,
  postSensorReadings,
  type IngestReadingPayload,
} from "../api/sensorIngestApi";
import { runSensorDetection } from "../api/sensorApi";

type SourceMode = IngestReadingPayload["source_mode"];

interface ParsedRow {
  line: number;
  payload: IngestReadingPayload | null;
  error: string | null;
  warning: string | null;
}

const MAX_ROWS = 20000;
const BATCH_SIZE = 200; // backend allows 500 per batch
const ID_RE = /^[A-Za-z0-9_-]+$/;
const NAME_RE = /^[a-z][a-z0-9_]*$/;
const QUALITIES = ["good", "suspect", "missing"] as const;

function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const flushRow = () => {
    row.push(field);
    field = "";
    if (row.some((f) => f.trim() !== "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      flushRow();
    } else {
      field += c;
    }
  }
  flushRow();
  return rows;
}

function normaliseTs(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  // No timezone given: treat as UTC, not the browser's local time.
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(s)) {
    s = s.replace(" ", "T") + "Z";
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function buildRows(
  table: string[][],
  mode: SourceMode,
  knownAssets: Set<string> | null,
  knownMetrics: Set<string> | null
): { rows: ParsedRow[]; headerError: string | null } {
  if (table.length === 0) return { rows: [], headerError: "The file is empty." };
  const header = table[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const missing = ["asset_id", "metric", "value"].filter((n) => col(n) < 0);
  if (missing.length > 0) {
    return {
      rows: [],
      headerError: `Missing required column(s): ${missing.join(", ")}. First row must be a header.`,
    };
  }
  const iAsset = col("asset_id");
  const iMetric = col("metric");
  const iValue = col("value");
  const iTs = col("ts");
  const iUnit = col("unit");
  const iDevice = col("device_id");
  const iQuality = col("quality");
  const get = (cells: string[], i: number) => (i >= 0 ? (cells[i] ?? "").trim() : "");

  const body = table.slice(1, MAX_ROWS + 1);
  const rows: ParsedRow[] = body.map((cells, idx) => {
    const line = idx + 2;
    const fail = (error: string): ParsedRow => ({ line, payload: null, error, warning: null });

    const asset_id = get(cells, iAsset);
    const metric = get(cells, iMetric);
    const valueRaw = get(cells, iValue);
    if (!asset_id || !ID_RE.test(asset_id) || asset_id.length > 64) return fail("Invalid asset_id");
    if (knownAssets && !knownAssets.has(asset_id)) return fail(`Unknown asset "${asset_id}"`);
    if (!metric || !NAME_RE.test(metric) || metric.length > 48) return fail("Invalid metric name");
    if (knownMetrics && !knownMetrics.has(metric)) return fail(`Unknown metric "${metric}"`);
    const value = Number(valueRaw);
    if (valueRaw === "" || !Number.isFinite(value)) return fail("Value is not a number");

    const payload: IngestReadingPayload = { asset_id, metric, value, source_mode: mode };

    const tsRaw = get(cells, iTs);
    let warning: string | null = null;
    if (tsRaw) {
      const ts = normaliseTs(tsRaw);
      if (!ts) return fail(`Unreadable timestamp "${tsRaw}"`);
      payload.ts = ts;
    } else {
      warning = "No timestamp: server time is used";
    }

    const unit = get(cells, iUnit);
    if (unit) {
      if (unit.length > 16) return fail("Unit longer than 16 characters");
      payload.unit = unit;
    }
    const device = get(cells, iDevice);
    if (device) {
      if (!ID_RE.test(device) || device.length > 64) return fail("Invalid device_id");
      payload.device_id = device;
    }
    const quality = get(cells, iQuality).toLowerCase();
    if (quality) {
      if (!(QUALITIES as readonly string[]).includes(quality)) return fail(`Invalid quality "${quality}"`);
      payload.quality = quality as (typeof QUALITIES)[number];
    }
    return { line, payload, error: null, warning };
  });
  return { rows, headerError: null };
}

export default function SensorCsvIntake() {
  const [fileName, setFileName] = useState("");
  const [table, setTable] = useState<string[][] | null>(null);
  const [mode, setMode] = useState<SourceMode>("public_dataset");
  const [knownAssets, setKnownAssets] = useState<Set<string> | null>(null);
  const [knownMetrics, setKnownMetrics] = useState<Set<string> | null>(null);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{
    inserted: number;
    duplicates: number;
    rejected: number;
    firstError: string | null;
    groups: Array<{ key: string; count: number }>;
    from: string | null;
    to: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [detectMsg, setDetectMsg] = useState<string | null>(null);

  // Load the registered assets and metrics so unknown names are flagged before sending.
  // If this fails, the backend still checks every batch.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [assets, metrics] = await Promise.all([
          fetchRegisteredAssetIds(),
          fetchRegisteredMetricNames(),
        ]);
        if (cancelled) return;
        if (assets.length > 0) setKnownAssets(new Set(assets));
        if (metrics.length > 0) setKnownMetrics(new Set(metrics));
      } catch {
        /* checks are skipped; backend still validates */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const parsed = useMemo(
    () => (table ? buildRows(table, mode, knownAssets, knownMetrics) : null),
    [table, mode, knownAssets, knownMetrics]
  );
  const validRows = useMemo(
    () => (parsed ? parsed.rows.filter((r) => r.payload !== null) : []),
    [parsed]
  );
  const badRows = useMemo(() => (parsed ? parsed.rows.filter((r) => r.error !== null) : []), [parsed]);
  const noTsCount = validRows.filter((r) => r.warning).length;

  const handleFile = async (file: File | null) => {
    setResult(null);
    setError(null);
    setDetectMsg(null);
    setProgress(0);
    if (!file) {
      setTable(null);
      setFileName("");
      return;
    }
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setTable(null);
      setFileName("");
      setError("Choose a .csv file.");
      return;
    }
    try {
      const text = await file.text();
      setFileName(file.name);
      setTable(parseCsv(text));
    } catch {
      setTable(null);
      setError("Could not read that file.");
    }
  };

  const handleSend = async () => {
    if (validRows.length === 0 || sending) return;
    setSending(true);
    setError(null);
    setResult(null);
    setDetectMsg(null);
    setProgress(0);
    const payloads = validRows.map((r) => r.payload as IngestReadingPayload);
    let inserted = 0;
    let duplicates = 0;
    let rejected = 0;
    let firstError: string | null = null;
    const groupMap = new Map<string, number>();
    let from: string | null = null;
    let to: string | null = null;
    for (const p of payloads) {
      const k = `${p.asset_id} / ${p.metric}`;
      groupMap.set(k, (groupMap.get(k) ?? 0) + 1);
      if (p.ts) {
        if (!from || p.ts < from) from = p.ts;
        if (!to || p.ts > to) to = p.ts;
      }
    }
    for (let i = 0; i < payloads.length; i += BATCH_SIZE) {
      const batch = payloads.slice(i, i + BATCH_SIZE);
      try {
        const res = await postSensorReadings(batch);
        inserted += res.inserted;
        duplicates += res.duplicates;
      } catch (err) {
        rejected += batch.length;
        if (!firstError) firstError = err instanceof Error ? err.message : "A batch was rejected";
      }
      setProgress(Math.min(i + BATCH_SIZE, payloads.length));
    }
    setResult({
      inserted,
      duplicates,
      rejected,
      firstError,
      groups: Array.from(groupMap, ([key, count]) => ({ key, count })),
      from,
      to,
    });
    setSending(false);
  };

  const handleDetect = async () => {
    setDetecting(true);
    setDetectMsg(null);
    try {
      const res = await runSensorDetection();
      setDetectMsg(
        `Detection finished: ${res.alerts_found} alert(s) found, ${res.new} new. Open Facility Command to review them.`
      );
    } catch (err) {
      setDetectMsg(err instanceof Error ? `Detection failed: ${err.message}` : "Detection failed.");
    } finally {
      setDetecting(false);
    }
  };

  return (
    <section className="rounded-xl border border-neutral-300 bg-white p-5">
      <h3 className="text-base font-semibold text-black">Sensor readings from a CSV file</h3>
      <p className="mt-1 text-sm text-neutral-700">
        Required columns: <span className="font-mono">asset_id, metric, value</span>. Optional:{" "}
        <span className="font-mono">ts, unit, device_id, quality</span>. Timestamps without a time zone are
        read as UTC. Rows already stored are skipped as duplicates.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm font-medium text-black hover:bg-neutral-100">
          <Upload className="h-4 w-4" />
          Choose CSV file
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            disabled={sending}
            onChange={(e) => {
              void handleFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
          />
        </label>
        <span className="text-sm text-neutral-700">{fileName || "No file chosen"}</span>
        <label className="ml-auto flex items-center gap-2 text-sm text-neutral-700">
          Source
          <select
            value={mode}
            disabled={sending}
            onChange={(e) => setMode(e.target.value as SourceMode)}
            className="rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-sm text-black"
          >
            <option value="public_dataset">public_dataset</option>
            <option value="simulated">simulated</option>
            <option value="live">live</option>
          </select>
        </label>
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {parsed?.headerError && (
        <div role="alert" className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {parsed.headerError}
        </div>
      )}

      {parsed && !parsed.headerError && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap gap-4 text-sm">
            <span className="font-mono tabular-nums text-black">{validRows.length} valid</span>
            <span className={`font-mono tabular-nums ${badRows.length ? "text-red-700" : "text-neutral-700"}`}>
              {badRows.length} with errors
            </span>
            {noTsCount > 0 && (
              <span className="font-mono tabular-nums text-amber-700">{noTsCount} without timestamp</span>
            )}
            {table && table.length - 1 > MAX_ROWS && (
              <span className="text-amber-700">Only the first {MAX_ROWS} rows are read.</span>
            )}
          </div>

          {badRows.length > 0 && (
            <div className="rounded-lg border border-neutral-300">
              <p className="border-b border-neutral-300 bg-neutral-50 px-3 py-2 text-sm font-medium text-black">
                Rows that will be skipped (first 10 of {badRows.length})
              </p>
              <ul className="divide-y divide-neutral-200 text-sm">
                {badRows.slice(0, 10).map((r) => (
                  <li key={r.line} className="px-3 py-1.5 text-neutral-800">
                    <span className="font-mono tabular-nums">Line {r.line}</span>: {r.error}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {validRows.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-neutral-300">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-neutral-50 text-neutral-700">
                  <tr>
                    <th className="px-3 py-2 font-medium">Line</th>
                    <th className="px-3 py-2 font-medium">Asset</th>
                    <th className="px-3 py-2 font-medium">Metric</th>
                    <th className="px-3 py-2 font-medium">Value</th>
                    <th className="px-3 py-2 font-medium">Time (UTC)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {validRows.slice(0, 8).map((r) => (
                    <tr key={r.line}>
                      <td className="px-3 py-1.5 font-mono tabular-nums">{r.line}</td>
                      <td className="px-3 py-1.5">{r.payload?.asset_id}</td>
                      <td className="px-3 py-1.5">{r.payload?.metric}</td>
                      <td className="px-3 py-1.5 font-mono tabular-nums">{r.payload?.value}</td>
                      <td className="px-3 py-1.5 font-mono tabular-nums">{r.payload?.ts ?? "server time"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <button
            type="button"
            disabled={validRows.length === 0 || sending}
            onClick={() => void handleSend()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Upload className="h-4 w-4" />
            {sending
              ? `Sending ${progress} of ${validRows.length}...`
              : `Send ${validRows.length} reading${validRows.length === 1 ? "" : "s"}`}
          </button>
        </div>
      )}

      {result && (
        <div className="mt-4 rounded-lg border border-neutral-300 bg-neutral-50 p-3 text-sm text-black">
          {result.inserted > 0 && result.rejected === 0 && (
            <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-900">
              <p className="font-semibold">
                {result.inserted} new reading{result.inserted === 1 ? "" : "s"} uploaded
              </p>
              <p className="mt-0.5 text-emerald-800">Saved to the sensor database and ready for detection.</p>
            </div>
          )}
          {result.inserted > 0 && result.rejected > 0 && (
            <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
              <p className="font-semibold">
                Partly uploaded: {result.inserted} saved, {result.rejected} rejected
              </p>
            </div>
          )}
          {result.inserted === 0 && result.rejected === 0 && (
            <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
              <p className="font-semibold">No new readings</p>
              <p className="mt-0.5 text-amber-800">
                All {result.duplicates} readings were already stored, so nothing was added.
              </p>
            </div>
          )}
          {result.inserted === 0 && result.rejected > 0 && (
            <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
              <p className="font-semibold">Nothing was uploaded</p>
            </div>
          )}
          <p className="mt-3 font-mono tabular-nums">
            {result.inserted} stored, {result.duplicates} duplicates, {result.rejected} rejected
          </p>
          {result.groups.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-neutral-800">
              {result.groups.map((g) => (
                <li key={g.key}>
                  <span className="font-mono">{g.key}</span>: {g.count} row{g.count === 1 ? "" : "s"} sent
                </li>
              ))}
            </ul>
          )}
          {result.from && result.to && (
            <p className="mt-1 text-neutral-700">
              Time range (UTC): <span className="font-mono tabular-nums">{result.from}</span> to{" "}
              <span className="font-mono tabular-nums">{result.to}</span>
            </p>
          )}
          {result.firstError && (
            <p className="mt-1 text-red-800">
              A batch was rejected: {result.firstError}. Nothing from that batch was saved.
            </p>
          )}
          <button
            type="button"
            disabled={detecting}
            onClick={() => void handleDetect()}
            className="mt-3 inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-black hover:bg-neutral-100 disabled:opacity-50"
          >
            <Activity className="h-4 w-4" />
            {detecting ? "Running detection..." : "Run detection"}
          </button>
          {detectMsg && <p className="mt-2 text-neutral-800">{detectMsg}</p>}
        </div>
      )}
    </section>
  );
}
