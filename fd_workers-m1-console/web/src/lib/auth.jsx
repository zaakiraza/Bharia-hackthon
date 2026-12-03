import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, session } from './api.js';

const AuthCtx = createContext(null);

export const MENU = [
  { to: '/', label: 'Dashboard', roles: '*' },
  { to: '/my-day', label: 'My day', roles: ['courier'] },
  {
    to: '/shipments',
    label: 'Shipments',
    roles: ['admin', 'dispatcher', 'finance', 'support', 'merchant', 'merchant_admin'],
  },
  {
    to: '/shipments/new',
    label: 'New shipment',
    roles: ['admin', 'dispatcher', 'merchant', 'merchant_admin'],
  },
  {
    to: '/addresses',
    label: 'Address book',
    roles: ['admin', 'dispatcher', 'merchant', 'merchant_admin'],
  },
  {
    to: '/imports',
    label: 'Bulk import',
    roles: ['admin', 'dispatcher', 'merchant', 'merchant_admin'],
  },
  {
    to: '/price-calculator',
    label: 'Price calculator',
    roles: ['admin', 'finance', 'dispatcher', 'support', 'merchant', 'merchant_admin'],
  },
  {
    to: '/dispatch',
    label: 'Dispatch board',
    roles: ['admin', 'dispatcher'],
    section: 'Operations',
  },
  { to: '/depot', label: 'Depot scanning', roles: ['admin', 'dispatcher'] },
  { to: '/routes', label: 'Routes', roles: ['admin', 'dispatcher', 'courier'] },
  {
    to: '/pickups',
    label: 'Pickups',
    roles: ['admin', 'dispatcher', 'support', 'merchant', 'merchant_admin', 'courier'],
  },
  {
    to: '/returns',
    label: 'Returns',
    roles: ['admin', 'dispatcher', 'support', 'merchant', 'merchant_admin'],
  },
  {
    to: '/return-requests',
    label: 'Customer returns',
    roles: ['admin', 'support', 'merchant', 'merchant_admin'],
  },
  {
    to: '/exceptions',
    label: 'Exceptions',
    roles: ['admin', 'dispatcher', 'support', 'merchant', 'merchant_admin'],
  },
  { to: '/couriers', label: 'Couriers', roles: ['admin', 'dispatcher', 'finance', 'support'] },
  { to: '/quality', label: 'Courier quality', roles: ['admin', 'dispatcher', 'finance'] },
  { to: '/vehicles', label: 'Vehicles', roles: ['admin', 'dispatcher'] },
  { to: '/fleet', label: 'Fleet maintenance', roles: ['admin', 'dispatcher'] },
  { to: '/shifts', label: 'Shifts and leave', roles: ['admin', 'dispatcher', 'courier'] },
  {
    to: '/merchants',
    label: 'Merchants',
    roles: ['admin', 'finance', 'dispatcher', 'support'],
    section: 'Business',
  },
  { to: '/invoices', label: 'Invoices', roles: ['admin', 'finance', 'merchant', 'merchant_admin'] },
  { to: '/cod', label: 'COD reconciliation', roles: ['admin', 'finance'] },
  { to: '/cash', label: 'Depot cash', roles: ['admin', 'finance'] },
  {
    to: '/settlements',
    label: 'COD settlements',
    roles: ['admin', 'finance', 'merchant', 'merchant_admin'],
  },
  {
    to: '/claims',
    label: 'Claims',
    roles: ['admin', 'finance', 'support', 'merchant', 'merchant_admin'],
  },
  { to: '/payouts', label: 'Courier payouts', roles: ['admin', 'finance'] },
  { to: '/reports', label: 'Reports', roles: ['admin', 'dispatcher', 'finance'] },
  {
    to: '/analytics',
    label: 'Analytics',
    roles: ['admin', 'finance', 'dispatcher', 'merchant', 'merchant_admin'],
  },
  {
    to: '/tickets',
    label: 'Support tickets',
    roles: ['admin', 'support', 'dispatcher', 'merchant', 'merchant_admin'],
    section: 'Service',
  },
  { to: '/calls', label: 'Calls', roles: ['admin', 'support'] },
  { to: '/developers', label: 'API and webhooks', roles: ['merchant_admin'] },
  { to: '/team', label: 'My team', roles: ['merchant_admin'] },
  { to: '/notifications', label: 'Notifications', roles: ['admin', 'support'] },
  { to: '/users', label: 'Users and roles', roles: ['admin'], section: 'Admin' },
  { to: '/applications', label: 'Merchant applications', roles: ['admin'] },
  { to: '/zones', label: 'Zones and depots', roles: ['admin', 'dispatcher'] },
  { to: '/settings', label: 'Settings', roles: ['admin'] },
  { to: '/audit', label: 'Audit log', roles: ['admin'] },
];

export function canSee(item, role) {
  return item.roles === '*' || item.roles.includes(role);
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  const loadMe = useCallback(async () => {
    if (!session.get()) {
      setUser(null);
      setReady(true);
      return;
    }
    try {
      setUser(await api('/auth/me'));
    } catch {
      session.clear();
      setUser(null);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    loadMe();
    const h = () => {
      if (!session.get()) setUser(null);
    };
    window.addEventListener('lm-session', h);
    return () => window.removeEventListener('lm-session', h);
  }, [loadMe]);

  const login = async (email, password, otp) => {
    let device = localStorage.getItem('lm.device');
    if (!device) {
      device = crypto.randomUUID();
      localStorage.setItem('lm.device', device);
    }
    const r = await api('/auth/login', {
      method: 'POST',
      body: { email, password, otp: otp || undefined, device },
    });
    session.set({ access_token: r.access_token, refresh_token: r.refresh_token });
    setUser(r.user);
    return r.user;
  };
  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* already signed out */
    }
    session.clear();
    setUser(null);
  };

  return (
    <AuthCtx.Provider value={{ user, ready, login, logout, reload: loadMe, setUser }}>
      {children}
    </AuthCtx.Provider>
  );
}

export function useAuth() {
  return useContext(AuthCtx);
}

export function hasRole(user, ...roles) {
  return !!user && roles.flat().includes(user.role);
}
