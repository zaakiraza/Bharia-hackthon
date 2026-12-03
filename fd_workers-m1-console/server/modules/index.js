// Every module exports `mount(app, ctx)`. Order matters only for overlapping paths.
import * as auth from './auth/routes.js';
import * as users from './users/routes.js';
import * as merchants from './merchants/routes.js';
import * as rateCards from './rate-cards/routes.js';
import * as geo from './geo/routes.js';
import * as shipments from './shipments/routes.js';
import * as imports from './imports/routes.js';
import * as couriers from './couriers/routes.js';
import * as shifts from './shifts/routes.js';
import * as dispatch from './dispatch/routes.js';
import * as routes from './routes/routes.js';
import * as tracking from './tracking/routes.js';
import * as pod from './pod/routes.js';
import * as returns from './returns/routes.js';
import * as cod from './cod/routes.js';
import * as billing from './billing/routes.js';
import * as payouts from './payouts/routes.js';
import * as support from './support/routes.js';
import * as notifications from './notifications/routes.js';
import * as webhooks from './webhooks/routes.js';
import * as reports from './reports/routes.js';
import * as admin from './admin/routes.js';
import * as pickups from './pickups/routes.js';
import * as claims from './claims/routes.js';
import * as settlements from './settlements/routes.js';
import * as jobs from './jobs/routes.js';
import * as depot from './depot/routes.js';
import * as exceptions from './exceptions/routes.js';
import * as feedback from './feedback/routes.js';
import * as cash from './cash/routes.js';
import * as fleet from './fleet/routes.js';
import * as onboarding from './onboarding/routes.js';
import * as bulk from './bulk/routes.js';
import * as analytics from './analytics/routes.js';
import * as team from './team/routes.js';
import * as customerReturns from './customer-returns/routes.js';
import * as calls from './calls/routes.js';
import * as exportsModule from './exports/routes.js';
import * as prefs from './prefs/routes.js';
import * as disputes from './disputes/routes.js';
import * as attendance from './attendance/routes.js';
import * as partner from './partner/routes.js';

export const MODULES = [
  auth,
  users,
  merchants,
  rateCards,
  geo,
  couriers,
  shifts,
  dispatch,
  routes,
  tracking,
  pod,
  returns,
  shipments,
  imports,
  cod,
  billing,
  payouts,
  support,
  notifications,
  webhooks,
  reports,
  admin,
  pickups,
  claims,
  settlements,
  jobs,
  depot,
  exceptions,
  feedback,
  cash,
  fleet,
  onboarding,
  bulk,
  analytics,
  team,
  customerReturns,
  calls,
  exportsModule,
  prefs,
  disputes,
  attendance,
  partner,
];
