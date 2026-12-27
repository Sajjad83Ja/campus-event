// Placeholder route page, lazy-loaded (B8 replaces with the admin reservations table).
import { StateView } from '../../components/StateView';

export default function AdminReservationsPage() {
  return (
    <div className="container" data-page="admin-reservations">
      <StateView
        status="empty"
        titleAs="h1"
        title="رزروها"
        description="فهرست رزروهای دانشجویان به‌زودی اینجا نمایش داده می‌شود."
      />
    </div>
  );
}
