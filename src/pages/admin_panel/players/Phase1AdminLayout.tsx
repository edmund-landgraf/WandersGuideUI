import { Outlet } from 'react-router-dom';
import { AdminGate } from './AdminGate';

/** Shared unlock gate for /phase1/admin and /phase1/admin/view/:id so the password is not asked again on navigation. */
export function Phase1AdminLayout() {
  return (
    <AdminGate>
      <Outlet />
    </AdminGate>
  );
}