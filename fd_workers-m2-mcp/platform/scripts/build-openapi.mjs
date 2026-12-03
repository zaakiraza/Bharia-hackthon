// Builds docs/openapi.yaml from the routes the app registers plus docs/api/catalog.mjs and schemas.mjs.
// Fails when a route has no catalog entry or a catalog entry has no route.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listRoutes } from './list-routes.mjs';
import { CATALOG } from '../docs/api/catalog.mjs';
import { SCHEMAS } from '../docs/api/schemas.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function schemaOf(x) {
  if (typeof x === 'string') {
    const nullable = x.endsWith('?');
    const t = nullable ? x.slice(0, -1) : x;
    let s;
    if (t.startsWith('$')) s = { $ref: `#/components/schemas/${t.slice(1)}` };
    else if (t === 'date') s = { type: 'string', format: 'date' };
    else if (t === 'datetime') s = { type: 'string', format: 'date-time' };
    else if (t === 'time') s = { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' };
    else if (t === 'paisa') s = { type: 'integer', description: 'Whole paisa (1 PKR = 100 paisa)' };
    else if (t === 'binary') s = { type: 'string', format: 'binary' };
    else if (t === 'array') s = { type: 'array', items: {} };
    else s = { type: t };
    if (nullable) s = s.$ref ? { oneOf: [s, { type: 'null' }] } : { ...s, nullable: true };
    return s;
  }
  if (Array.isArray(x)) {
    if (x[0] === 'enum') return { enum: x.slice(1) };
    return { type: 'array', items: schemaOf(x[0]) };
  }
  return {
    type: 'object',
    properties: Object.fromEntries(Object.entries(x).map(([k, v]) => [k, schemaOf(v)])),
  };
}

function toOpenApiPath(p) {
  return p.replace(/:(\w+)/g, '{$1}');
}

const QUERY_DOC = {
  page: ['integer', 'Page number, from 1'],
  per_page: ['integer', 'Items per page, 1 to 100 (default 25)'],
  sort: ['string', 'Column to sort by; prefix with - for descending'],
  q: ['string', 'Search text'],
  date: ['string', 'Day, YYYY-MM-DD (PKT)'],
  from: ['string', 'First day, YYYY-MM-DD'],
  to: ['string', 'Last day, YYYY-MM-DD'],
  format: ['string', 'csv for a CSV download'],
  week_start: ['string', 'Monday of the week, YYYY-MM-DD'],
};

export async function build() {
  const routes = await listRoutes();
  const keys = new Set(routes.map((r) => `${r.method} ${r.path}`));
  const missing = [...keys].filter((k) => !CATALOG[k]);
  const stale = Object.keys(CATALOG).filter((k) => !keys.has(k));
  if (missing.length || stale.length) {
    throw new Error(
      `Catalog out of date.\nRoutes without an entry:\n  ${missing.join('\n  ')}\nEntries without a route:\n  ${stale.join('\n  ')}`,
    );
  }
  const paths = {};
  for (const r of routes) {
    const [summary, roles, body, resp, query = []] = CATALOG[`${r.method} ${r.path}`];
    const p = toOpenApiPath(r.path);
    const tag = r.path === '/health' ? 'health' : r.path.split('/')[2];
    const params = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({
      name: m[1],
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    for (const q of query)
      params.push({
        name: q,
        in: 'query',
        required: false,
        schema: { type: QUERY_DOC[q]?.[0] ?? 'string' },
        ...(QUERY_DOC[q] ? { description: QUERY_DOC[q][1] } : {}),
      });
    const op = {
      tags: [tag],
      summary,
      description: roles[0] === 'public' ? 'No sign-in needed.' : `Roles: ${roles.join(', ')}.`,
      operationId: `${r.method.toLowerCase()}${r.path.replace(/[:/.-](\w)/g, (_, c) => c.toUpperCase()).replace(/^Api/, '')}`,
      ...(roles[0] === 'public' ? { security: [] } : {}),
      ...(params.length ? { parameters: params } : {}),
    };
    if (body) {
      const media =
        body === 'Csv'
          ? 'text/csv'
          : body === 'Binary'
            ? 'application/octet-stream'
            : 'application/json';
      op.requestBody = {
        required: true,
        content: { [media]: { schema: { $ref: `#/components/schemas/${body}` } } },
      };
    }
    const ok = r.method === 'POST' && /create|Create|Created/.test(resp ?? '') ? '201' : '200';
    op.responses = {
      [resp ? ok : '204']: resp
        ? {
            description: 'OK',
            content: {
              [resp === 'Csv'
                ? 'text/csv'
                : resp === 'Html'
                  ? 'text/html'
                  : resp === 'Binary'
                    ? 'application/octet-stream'
                    : 'application/json']: { schema: { $ref: `#/components/schemas/${resp}` } },
            },
          }
        : { description: 'Done' },
      ...(roles[0] === 'public'
        ? {}
        : {
            401: { $ref: '#/components/responses/Unauthorized' },
            403: { $ref: '#/components/responses/Forbidden' },
          }),
      ...(params.some((x) => x.in === 'path')
        ? { 404: { $ref: '#/components/responses/NotFound' } }
        : {}),
      ...(body ? { 422: { $ref: '#/components/responses/Invalid' } } : {}),
    };
    (paths[p] ??= {})[r.method.toLowerCase()] = op;
  }
  const err = (d) => ({
    description: d,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
  });
  return {
    openapi: '3.0.3',
    info: {
      title: 'Last Mile Logistics API',
      version: '7.2.0',
      description:
        'All amounts are whole paisa. Days are PKT (UTC+5). The operations handbook (docs/OPERATIONS.md) defines the business rules.',
    },
    servers: [{ url: 'http://localhost:3000' }],
    security: [{ bearer: [] }, { apiKey: [] }],
    tags: [
      ...new Set(Object.values(paths).flatMap((ops) => Object.values(ops).map((o) => o.tags[0]))),
    ]
      .sort()
      .map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          description: 'Access token from POST /api/auth/login (15 minutes)',
        },
        apiKey: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Api-Key',
          description: 'Merchant API key',
        },
      },
      responses: {
        Unauthorized: err('Not signed in or the token expired'),
        Forbidden: err('Your role cannot do this, or it is not your data'),
        NotFound: err('Not found'),
        Invalid: err('Some fields are not valid'),
      },
      schemas: Object.fromEntries(Object.entries(SCHEMAS).map(([k, v]) => [k, schemaOf(v)])),
    },
  };
}

// Minimal YAML writer for plain JSON data.
function yaml(v, indent = 0) {
  const pad = '  '.repeat(indent);
  const scalar = (x) => {
    if (x === null) return 'null';
    if (typeof x === 'number' || typeof x === 'boolean') return String(x);
    const s = String(x);
    return /^[\w./ -]*$/.test(s) &&
      s !== '' &&
      !/^(true|false|null|yes|no|\d.*)$/i.test(s) &&
      !s.includes(': ')
      ? s
      : JSON.stringify(s);
  };
  if (Array.isArray(v)) {
    if (!v.length) return ' []';
    return v
      .map((x) =>
        x !== null && typeof x === 'object'
          ? `\n${pad}-${yaml(x, indent + 1).replace(/^\n\s*/, ' ')}`
          : `\n${pad}- ${scalar(x)}`,
      )
      .join('');
  }
  if (v !== null && typeof v === 'object') {
    const entries = Object.entries(v);
    if (!entries.length) return ' {}';
    return entries
      .map(
        ([k, x]) =>
          `\n${pad}${/^[\w$/{}.-]+$/.test(k) && !/^\d/.test(k) ? k : JSON.stringify(k)}:${x !== null && typeof x === 'object' ? yaml(x, indent + 1) : ` ${scalar(x)}`}`,
      )
      .join('');
  }
  return ` ${scalar(v)}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const doc = await build();
  const out = path.join(ROOT, 'docs', 'openapi.yaml');
  fs.writeFileSync(
    out,
    `# Generated by scripts/build-openapi.mjs. Do not edit by hand.${yaml(doc)}\n`,
  );
  console.log(
    `Wrote ${out}: ${Object.keys(doc.paths).length} paths, ${Object.keys(doc.components.schemas).length} schemas`,
  );
}
