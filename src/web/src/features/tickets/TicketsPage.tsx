// Placeholder route page (B8 replaces with the real tickets list).
import { StateView } from '../../components/StateView';

export default function TicketsPage() {
  return (
    <div className="container" data-page="tickets">
      <StateView
        status="empty"
        titleAs="h1"
        title="بلیت‌های من"
        description="فهرست بلیت‌های شما به‌زودی اینجا نمایش داده می‌شود."
      />
    </div>
  );
}
