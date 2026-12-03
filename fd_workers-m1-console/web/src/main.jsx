import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  createBrowserRouter,
  RouterProvider,
  Navigate,
  Outlet,
  useLocation,
} from 'react-router-dom';
import { AuthProvider, useAuth, MENU, canSee } from './lib/auth.jsx';
import { LangProvider } from './i18n/index.jsx';
import Layout from './components/Layout.jsx';
import './styles.css';
import Login from './pages/Login.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Track from './pages/Track.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Shipments from './pages/Shipments.jsx';
import ShipmentDetail from './pages/ShipmentDetail.jsx';
import NewShipment from './pages/NewShipment.jsx';
import Imports from './pages/Imports.jsx';
import Dispatch from './pages/Dispatch.jsx';
import RoutesPage from './pages/Routes.jsx';
import RouteDetail from './pages/RouteDetail.jsx';
import Returns from './pages/Returns.jsx';
import Couriers from './pages/Couriers.jsx';
import CourierDetail from './pages/CourierDetail.jsx';
import Vehicles from './pages/Vehicles.jsx';
import Shifts from './pages/Shifts.jsx';
import Merchants from './pages/Merchants.jsx';
import MerchantDetail from './pages/MerchantDetail.jsx';
import Invoices from './pages/Invoices.jsx';
import InvoiceDetail from './pages/InvoiceDetail.jsx';
import Cod from './pages/Cod.jsx';
import Payouts from './pages/Payouts.jsx';
import PayoutDetail from './pages/PayoutDetail.jsx';
import Reports from './pages/Reports.jsx';
import Tickets from './pages/Tickets.jsx';
import TicketDetail from './pages/TicketDetail.jsx';
import Developers from './pages/Developers.jsx';
import Notifications from './pages/Notifications.jsx';
import Users from './pages/Users.jsx';
import Settings from './pages/Settings.jsx';
import Audit from './pages/Audit.jsx';
import Profile from './pages/Profile.jsx';
import NotFound from './pages/NotFound.jsx';
import Pickups from './pages/Pickups.jsx';
import PickupDetail from './pages/PickupDetail.jsx';
import Claims from './pages/Claims.jsx';
import ClaimDetail from './pages/ClaimDetail.jsx';
import Settlements from './pages/Settlements.jsx';
import SettlementDetail from './pages/SettlementDetail.jsx';
import AddressBook from './pages/AddressBook.jsx';
import Zones from './pages/Zones.jsx';
import MyDay from './pages/MyDay.jsx';
import Depot from './pages/Depot.jsx';
import Exceptions from './pages/Exceptions.jsx';
import Quality from './pages/Quality.jsx';
import Cash from './pages/Cash.jsx';
import Fleet from './pages/Fleet.jsx';
import Applications from './pages/Applications.jsx';
import Apply from './pages/Apply.jsx';
import Analytics from './pages/Analytics.jsx';
import Team from './pages/Team.jsx';
import ReturnRequests from './pages/ReturnRequests.jsx';
import Calls from './pages/Calls.jsx';
import RateSimulator from './pages/RateSimulator.jsx';
import Prices from './pages/Prices.jsx';

function RequireAuth() {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <div className="pad muted">Loading…</div>;
  if (!user)
    return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <Outlet />;
}

/** Hides a route from roles that do not have it in their menu (the server still checks every request). */
function RoleRoute({ path, children }) {
  const { user } = useAuth();
  const item = MENU.find((m) => m.to === path);
  if (item && !canSee(item, user.role)) return <NotFound forbidden />;
  return children;
}
const R = (path, el) => <RoleRoute path={path}>{el}</RoleRoute>;

const router = createBrowserRouter([
  { path: '/login', element: <Login /> },
  { path: '/reset', element: <ResetPassword /> },
  { path: '/track/:token', element: <Track /> },
  { path: '/track', element: <Track /> },
  { path: '/apply', element: <Apply /> },
  { path: '/prices', element: <Prices /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <Layout />,
        children: [
          { index: true, element: <Dashboard /> },
          { path: 'shipments', element: R('/shipments', <Shipments />) },
          { path: 'shipments/new', element: R('/shipments/new', <NewShipment />) },
          { path: 'shipments/:id', element: <ShipmentDetail /> },
          { path: 'shipments/:id/:tab', element: <ShipmentDetail /> },
          { path: 'imports', element: R('/imports', <Imports />) },
          { path: 'imports/:id', element: R('/imports', <Imports />) },
          { path: 'dispatch', element: R('/dispatch', <Dispatch />) },
          { path: 'routes', element: R('/routes', <RoutesPage />) },
          { path: 'routes/:id', element: R('/routes', <RouteDetail />) },
          { path: 'returns', element: R('/returns', <Returns />) },
          { path: 'couriers', element: R('/couriers', <Couriers />) },
          { path: 'couriers/:id', element: <CourierDetail /> },
          { path: 'couriers/:id/:tab', element: <CourierDetail /> },
          { path: 'vehicles', element: R('/vehicles', <Vehicles />) },
          { path: 'shifts', element: R('/shifts', <Shifts />) },
          { path: 'merchants', element: R('/merchants', <Merchants />) },
          { path: 'merchants/:id', element: <MerchantDetail /> },
          { path: 'merchants/:id/:tab', element: <MerchantDetail /> },
          { path: 'invoices', element: R('/invoices', <Invoices />) },
          { path: 'invoices/:id', element: R('/invoices', <InvoiceDetail />) },
          { path: 'cod', element: R('/cod', <Cod />) },
          { path: 'payouts', element: R('/payouts', <Payouts />) },
          { path: 'payouts/:id', element: R('/payouts', <PayoutDetail />) },
          { path: 'reports', element: R('/reports', <Reports />) },
          { path: 'reports/:tab', element: R('/reports', <Reports />) },
          { path: 'tickets', element: R('/tickets', <Tickets />) },
          { path: 'tickets/:id', element: R('/tickets', <TicketDetail />) },
          { path: 'developers', element: R('/developers', <Developers />) },
          { path: 'notifications', element: R('/notifications', <Notifications />) },
          { path: 'users', element: R('/users', <Users />) },
          { path: 'users/:id', element: R('/users', <Users />) },
          { path: 'settings', element: R('/settings', <Settings />) },
          { path: 'settings/:tab', element: R('/settings', <Settings />) },
          { path: 'audit', element: R('/audit', <Audit />) },
          { path: 'profile', element: <Profile /> },
          { path: 'pickups', element: R('/pickups', <Pickups />) },
          { path: 'pickups/:id', element: R('/pickups', <PickupDetail />) },
          { path: 'claims', element: R('/claims', <Claims />) },
          { path: 'claims/:id', element: R('/claims', <ClaimDetail />) },
          { path: 'settlements', element: R('/settlements', <Settlements />) },
          { path: 'settlements/:id', element: R('/settlements', <SettlementDetail />) },
          { path: 'addresses', element: R('/addresses', <AddressBook />) },
          { path: 'zones', element: R('/zones', <Zones />) },
          { path: 'my-day', element: R('/my-day', <MyDay />) },
          { path: 'depot', element: R('/depot', <Depot />) },
          { path: 'exceptions', element: R('/exceptions', <Exceptions />) },
          { path: 'quality', element: R('/quality', <Quality />) },
          { path: 'cash', element: R('/cash', <Cash />) },
          { path: 'analytics', element: R('/analytics', <Analytics />) },
          { path: 'team', element: R('/team', <Team />) },
          { path: 'return-requests', element: R('/return-requests', <ReturnRequests />) },
          { path: 'calls', element: R('/calls', <Calls />) },
          { path: 'price-calculator', element: R('/price-calculator', <RateSimulator />) },
          { path: 'fleet', element: R('/fleet', <Fleet />) },
          { path: 'applications', element: R('/applications', <Applications />) },
          { path: 'applications/:id', element: R('/applications', <Applications />) },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
]);

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <LangProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </LangProvider>
  </React.StrictMode>,
);
