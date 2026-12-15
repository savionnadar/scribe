const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { inflateRawSync } = require('node:zlib');

const ROOT = __dirname;
for (const line of (fs.existsSync(path.join(ROOT, '.env')) ? fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/) : [])) {
  const match = line.match(/^\s*SARVAM_API_KEY\s*=\s*(.*?)\s*$/);
  if (match && !process.env.SARVAM_API_KEY) process.env.SARVAM_API_KEY = match[1].replace(/^(['"])(.*)\1$/, '$2');
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const BASE = 'https://api.sarvam.ai/doc-ai/v1';
const TERMINAL = new Set(['completed', 'partially_completed', 'failed', 'rejected']);

function markdownFromZip(bytes) {
  const endOfDirectory = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const searchFrom = Math.max(0, bytes.length - 22 - 0xffff);
  const end = bytes.lastIndexOf(endOfDirectory, bytes.length - 22);
  if (end < searchFrom) throw new Error('Sarvam returned an invalid ZIP archive.');
  const entries = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < entries; i++) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) throw new Error('Sarvam ZIP directory is invalid.');
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (name.toLowerCase().endsWith('.md')) {
      if (bytes.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Sarvam Markdown file is invalid.');
      const localNameLength = bytes.readUInt16LE(localOffset + 26);
      const localExtraLength = bytes.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
      const content = method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
      if (!content) throw new Error(`Unsupported ZIP compression method: ${method}.`);
      const markdown = content.toString('utf8')
        .replace(/^\uFEFF/, '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim();
      if (!markdown || markdown.startsWith('PK')) throw new Error('Sarvam returned an empty or invalid Markdown file.');
      return markdown;
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error('Sarvam ZIP did not contain a Markdown file.');
}

async function digitise(req, res) {
  if (!process.env.SARVAM_API_KEY) return send(res, 503, { error: 'Set SARVAM_API_KEY in .env, then restart Scribe.' });
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 25 * 1024 * 1024) return send(res, 413, { error: 'PDF must be 25 MB or smaller.' });
    chunks.push(chunk);
  }
  if (!size || req.headers['content-type'] !== 'application/pdf') return send(res, 400, { error: 'Upload a PDF file.' });
  const headers = { 'api-subscription-key': process.env.SARVAM_API_KEY };
  const form = new FormData();
  form.append('file', new Blob([Buffer.concat(chunks)], { type: 'application/pdf' }), 'handwritten-notes.pdf');
  form.append('language', 'en-IN');
  form.append('output_format', 'md');
  form.append('content_type', 'handwritten');
  form.append('auto_orient', 'true');
  const submitted = await fetch(`${BASE}/job/digitise`, { method: 'POST', headers, body: form });
  if (!submitted.ok) throw new Error(`Sarvam ${submitted.status}: ${await submitted.text()}`);
  const { job_id: jobId } = await submitted.json();
  if (!jobId) throw new Error('Sarvam did not return a job ID.');
  let status;
  do {
    await new Promise(resolve => setTimeout(resolve, 2000));
    const response = await fetch(`${BASE}/job/${encodeURIComponent(jobId)}/status`, { headers });
    if (!response.ok) throw new Error(`Status check failed (${response.status}).`);
    status = await response.json();
  } while (!TERMINAL.has(status.status));
  if (status.status === 'failed' || status.status === 'rejected') throw new Error(`Sarvam job ${status.status}.`);
  const linkResponse = await fetch(`${BASE}/job/${encodeURIComponent(jobId)}/download-url`, { headers });
  if (!linkResponse.ok) throw new Error(`Could not get output URL (${linkResponse.status}).`);
  const link = await linkResponse.json();
  const output = await fetch(link.url, { method: link.method || 'GET', headers: link.headers ?? {} });
  if (!output.ok) throw new Error(`Could not download converted Markdown (${output.status}).`);
  const markdown = markdownFromZip(Buffer.from(await output.arrayBuffer()));
  send(res, 200, { markdown });
}

function send(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/digitise' && req.method === 'POST') return await digitise(req, res);
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found.' });
    const requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.resolve(ROOT, `.${requested}`);
    if (!file.startsWith(ROOT + path.sep) && file !== path.join(ROOT, 'index.html')) return send(res, 403, { error: 'Forbidden.' });
    const data = await fs.promises.readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch (error) {
    if (res.headersSent) return res.end();
    if (error.code === 'ENOENT') return send(res, 404, { error: 'Not found.' });
    send(res, 500, { error: error.message || 'Request failed.' });
  }
}).listen(Number(process.env.PORT) || 8000, () => console.log(`Scribe running at http://localhost:${Number(process.env.PORT) || 8000}`));
