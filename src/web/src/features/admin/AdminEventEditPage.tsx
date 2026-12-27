// Placeholder route page, lazy-loaded (B8 replaces with the edit-event form).
import { StateView } from '../../components/StateView';

export default function AdminEventEditPage() {
  return (
    <div className="container" data-page="admin-event-edit">
      <StateView
        status="empty"
        titleAs="h1"
        title="ویرایش رویداد"
        description="فرم ویرایش رویداد به‌زودی اینجا قرار می‌گیرد."
      />
    </div>
  );
}
