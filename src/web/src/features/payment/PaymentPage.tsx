// Placeholder route page, lazy-loaded (B9 replaces with the simulated payment gateway form).
import { StateView } from '../../components/StateView';

export default function PaymentPage() {
  return (
    <div className="container" data-page="payment">
      <StateView
        status="empty"
        titleAs="h1"
        title="درگاه پرداخت"
        description="درگاه پرداخت شبیه‌سازی‌شده به‌زودی اینجا قرار می‌گیرد."
      />
    </div>
  );
}
