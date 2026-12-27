// Placeholder route page (B7 replaces with the real hold review + countdown + checkout).
import { StateView } from '../../components/StateView';

export default function CheckoutPage() {
  return (
    <div className="container" data-page="checkout">
      <StateView
        status="empty"
        titleAs="h1"
        title="تأیید رزرو"
        description="خلاصه رزرو و شمارش معکوس مهلت پرداخت به‌زودی اینجا نمایش داده می‌شود."
      />
    </div>
  );
}
