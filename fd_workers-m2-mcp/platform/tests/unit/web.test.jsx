import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  rupees,
  toPaisa,
  dateTime,
  date,
  time,
  mondayOf,
  addDays,
  kg,
  litres,
  label,
} from '../../web/src/lib/format.js';
import { qs } from '../../web/src/lib/api.js';
import { canSee, MENU } from '../../web/src/lib/auth.jsx';
import TicketThread, { linkify } from '../../web/src/components/TicketThread.jsx';
import {
  Badge,
  Money,
  Table,
  Pager,
  KeyValue,
  ErrorBox,
  Tabs,
  Field,
  Stat,
} from '../../web/src/components/ui.jsx';

const html = (el) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>);

describe('format', () => {
  it('rupees and paisa', () => {
    expect(rupees(123456789)).toBe('1,234,567.89');
    expect(rupees(-5)).toBe('-0.05');
    expect(rupees(null)).toBe('');
    expect(toPaisa('1,500.5')).toBe(150050);
    expect(toPaisa('0.07')).toBe(7);
    expect(Number.isNaN(toPaisa('abc'))).toBe(true);
    expect(Number.isNaN(toPaisa('1.234'))).toBe(true);
  });
  it('dates in PKT', () => {
    expect(dateTime('2026-12-08T19:30:00.000Z')).toBe('2026-12-09 00:30');
    expect(date('2026-12-08T19:30:00.000Z')).toBe('2026-12-09');
    expect(date('2026-12-09')).toBe('2026-12-09');
    expect(time('2026-12-09T05:30:00.000Z')).toBe('10:30');
    expect(mondayOf('2026-12-13')).toBe('2026-12-07');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('units and labels', () => {
    expect(kg(1500)).toBe('1.50 kg');
    expect(kg(2000)).toBe('2 kg');
    expect(litres(120000)).toBe('120 L');
    expect(label('out_for_delivery')).toBe('Out for delivery');
  });
  it('query strings skip empty values', () => {
    expect(qs({ a: 1, b: '', c: null, d: 'x y' })).toBe('?a=1&d=x+y');
    expect(qs({})).toBe('');
  });
});

describe('menus', () => {
  it('each role sees its own screens', () => {
    const see = (role) => MENU.filter((m) => canSee(m, role)).map((m) => m.to);
    expect(see('courier')).toEqual(expect.arrayContaining(['/my-day', '/routes']));
    expect(see('courier')).not.toContain('/invoices');
    expect(see('merchant')).not.toContain('/users');
    expect(see('merchant_admin')).toContain('/developers');
    expect(see('merchant')).not.toContain('/developers');
    expect(see('admin')).toContain('/audit');
  });
});

describe('components', () => {
  it('ticket messages are text, links are clickable', () => {
    const out = html(
      <TicketThread
        messages={[
          {
            id: 1,
            body: '<img src=x onerror=alert(1)> see https://example.com/a?b=1',
            internal: false,
            created_at: '2026-12-09T05:30:00Z',
            author_name: 'Ali',
          },
        ]}
      />,
    );
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(out).toContain('<a href="https://example.com/a?b=1"');
    expect(linkify('no links')).toEqual(['no links']);
  });
  it('internal notes are marked', () => {
    const out = html(
      <TicketThread
        messages={[{ id: 1, body: 'x', internal: true, created_at: '2026-12-09T05:30:00Z' }]}
      />,
    );
    expect(out).toContain('class="internal"');
    expect(out).toContain('Internal note');
  });
  it('badges, money and stats', () => {
    expect(html(<Badge value="out_for_delivery" />)).toContain('badge amber');
    expect(html(<Money paisa={150050} />)).toContain('1,500.50');
    expect(html(<Stat label="Done" value={3} to="/x" />)).toContain('href="/x"');
  });
  it('table, pager, key-value and tabs', () => {
    expect(html(<Table rows={[]} columns={[]} empty="Nothing" />)).toContain('Nothing');
    const t = html(
      <Table
        rows={[{ id: 1, a: 'A' }]}
        columns={[
          { label: 'A', key: 'a' },
          { label: 'N', num: true, render: () => 5 },
        ]}
      />,
    );
    expect(t).toContain('<td>A</td>');
    expect(t).toContain('class="n"');
    expect(html(<Pager page={2} per={25} total={60} onPage={() => {}} />)).toContain('Page 2 of 3');
    expect(html(<KeyValue items={[['K', 'V'], false, ['Empty', null]]} />)).toContain('—');
    expect(
      html(<Tabs tabs={[{ id: 'a', label: 'A', count: 2 }]} active="a" onChange={() => {}} />),
    ).toContain('aria-selected="true"');
  });
  it('errors list their fields', () => {
    const out = html(
      <ErrorBox
        error={{ message: 'Bad', details: { recipient_phone: 'must be a mobile', retry_after: 3 } }}
      />,
    );
    expect(out).toContain('Recipient phone');
    expect(out).not.toContain('retry_after');
    expect(
      html(
        <Field label="L" error="E">
          <input />
        </Field>,
      ),
    ).toContain('class="field bad"');
  });
});
