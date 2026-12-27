// Placeholder route page (B7 replaces with the real event detail + seat map).
import { StateView } from '../../components/StateView';

export default function EventDetailPage() {
  return (
    <div className="container" data-page="event-detail">
      <StateView
        status="empty"
        titleAs="h1"
        title="جزئیات رویداد"
        description="جزئیات رویداد و نقشه صندلی‌ها به‌زودی اینجا نمایش داده می‌شود."
      />
    </div>
  );
}
