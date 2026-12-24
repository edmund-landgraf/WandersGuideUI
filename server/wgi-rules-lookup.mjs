// Read-only reverse lookup from vps-unwh wgi_rules. The browser never sees Postgres.
import { createServer } from 'node:http';
import { createWgiRulesLookup } from './wgi-rules-lookup-core.mjs';

const host = process.env.WGI_RULES_LOOKUP_HOST || '127.0.0.1';
const port = Number(process.env.WGI_RULES_LOOKUP_PORT || 8788);
if (host !== '127.0.0.1' && host !== '::1') {
  console.error('wgi-rules-lookup: refusing to listen outside loopback.');
  process.exit(1);
}

const allowOrigins = (process.env.WGI_RULES_LOOKUP_ORIGINS || 'http://localhost:5194,http://127.0.0.1:5194')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

const lookup = createWgiRulesLookup({ allowOrigins });
const server = createServer((req, res) => {
  lookup.handle(req, res).catch((error) => {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ message: 'Mapping lookup failed.' }));
    }
    console.error('wgi-rules-lookup: request failed', error);
  });
});
server.listen(port, host, () => {
  console.error(`wgi-rules-lookup: listening on http://${host}:${port}`);
});
