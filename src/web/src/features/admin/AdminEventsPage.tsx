// Placeholder route page, lazy-loaded (B8 replaces with the admin events table).
import { StateView } from '../../components/StateView';

export default function AdminEventsPage() {
  return (
    <div className="container" data-page="admin-events">
      <StateView
        status="empty"
        titleAs="h1"
        title="پنل مدیریت — رویدادها"
        description="فهرست رویدادها برای مدیریت به‌زودی اینجا نمایش داده می‌شود."
      />
    </div>
  );
}
