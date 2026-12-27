// Placeholder route page, lazy-loaded (B9 replaces with the payment result view).
import { StateView } from '../../components/StateView';

export default function PaymentResultPage() {
  return (
    <div className="container" data-page="payment-result">
      <StateView
        status="empty"
        titleAs="h1"
        title="نتیجه پرداخت"
        description="نتیجه پرداخت و بلیت‌های صادرشده به‌زودی اینجا نمایش داده می‌شود."
      />
    </div>
  );
}
