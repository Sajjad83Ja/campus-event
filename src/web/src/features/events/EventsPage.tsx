// Placeholder route page (B7 replaces with the real events list).
import { StateView } from '../../components/StateView';

export default function EventsPage() {
  return (
    <div className="container" data-page="events">
      <StateView
        status="empty"
        titleAs="h1"
        title="رویدادهای پیشِ رو"
        description="فهرست رویدادهای پیشِ رو به‌زودی اینجا نمایش داده می‌شود."
      />
    </div>
  );
}
