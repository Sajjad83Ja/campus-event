// Placeholder route page, lazy-loaded (B8 replaces with the create-event form).
import { StateView } from '../../components/StateView';

export default function AdminEventNewPage() {
  return (
    <div className="container" data-page="admin-event-new">
      <StateView
        status="empty"
        titleAs="h1"
        title="رویداد جدید"
        description="فرم ساخت رویداد جدید به‌زودی اینجا قرار می‌گیرد."
      />
    </div>
  );
}
