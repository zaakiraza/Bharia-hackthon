import { Link } from 'react-router-dom';
import { useApi, useQueryState } from '../lib/hooks.js';
import { qs } from '../lib/api.js';
import { Page, Table, ErrorBox, Loading, Select, Tabs } from '../components/ui.jsx';
import { ZONES, todayPkt, mondayOf, addDays, dateTime, label } from '../lib/format.js';

const stars = (n) => (n ? '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n)) : '—');

export default function Quality() {
  const [f, setF] = useQueryState({
    view: 'scorecards',
    week_start: mondayOf(addDays(todayPkt(), -7)),
    zone: '',
  });
  const cards = useApi(
    f.view === 'scorecards'
      ? `/quality/scorecards${qs({ week_start: f.week_start, zone: f.zone })}`
      : null,
  );
  const fb = useApi(f.view === 'feedback' ? '/quality/feedback' : null);
  const att = useApi(
    f.view === 'attendance'
      ? `/attendance/report${qs({ week_start: f.week_start, zone: f.zone })}`
      : null,
  );
  return (
    <Page
      title="Courier quality"
      actions={
        ['scorecards', 'attendance'].includes(f.view) && (
          <>
            <input
              type="date"
              value={f.week_start}
              onChange={(e) => setF({ week_start: mondayOf(e.target.value) })}
            />
            <Select
              value={f.zone}
              onChange={(zone) => setF({ zone })}
              options={ZONES}
              placeholder="All zones"
            />
          </>
        )
      }
    >
      <Tabs
        tabs={[
          { id: 'scorecards', label: 'Weekly scorecards' },
          { id: 'feedback', label: 'Recipient feedback' },
          { id: 'attendance', label: 'Attendance' },
        ]}
        active={f.view}
        onChange={(view) => setF({ view })}
      />
      <ErrorBox error={cards.error || fb.error} />
      {f.view === 'scorecards' &&
        (cards.loading && !cards.data ? (
          <Loading />
        ) : (
          cards.data && (
            <Table
              rowKey="courier_id"
              rows={cards.data.couriers}
              columns={[
                {
                  label: 'Courier',
                  render: (c) => <Link to={`/couriers/${c.courier_id}`}>{c.name}</Link>,
                },
                { label: 'Zone', render: (c) => label(c.zone) },
                { label: 'Deliveries', key: 'deliveries', num: true },
                {
                  label: 'On time',
                  num: true,
                  render: (c) => (c.on_time_pct === null ? '—' : `${c.on_time_pct}%`),
                },
                { label: 'Failed', key: 'failed_attempts', num: true },
                { label: 'Ratings', key: 'ratings', num: true },
                { label: 'Average', render: (c) => stars(c.average_stars) },
                { label: 'Overall rating', key: 'rating', num: true },
                { label: 'Complaints', key: 'complaints', num: true },
              ]}
            />
          )
        ))}
      {f.view === 'feedback' && fb.data && (
        <Table
          rowKey="id"
          rows={fb.data}
          columns={[
            { label: 'When', render: (x) => dateTime(x.at) },
            {
              label: 'Shipment',
              render: (x) => <Link to={`/shipments/${x.shipment_id}`}>{x.shipment_id}</Link>,
            },
            { label: 'Courier', key: 'courier_name' },
            { label: 'Stars', render: (x) => stars(x.stars) },
            { label: 'Comment', key: 'comment' },
          ]}
        />
      )}
      {f.view === 'attendance' && att.data && (
        <Table
          rowKey="courier_id"
          rows={att.data.couriers}
          columns={[
            {
              label: 'Courier',
              render: (c) => <Link to={`/couriers/${c.courier_id}`}>{c.name}</Link>,
            },
            { label: 'Zone', render: (c) => label(c.zone) },
            { label: 'Shifts worked', key: 'shifts_worked', num: true },
            { label: 'Late', key: 'late', num: true },
            { label: 'Absent', key: 'absent', num: true },
          ]}
        />
      )}
    </Page>
  );
}
