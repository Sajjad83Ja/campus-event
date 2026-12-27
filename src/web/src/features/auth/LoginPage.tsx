// Placeholder route page (B8 replaces with the real login form).
import { StateView } from '../../components/StateView';

export default function LoginPage() {
  return (
    <div className="container" data-page="login">
      <StateView
        status="empty"
        titleAs="h1"
        title="ورود به حساب"
        description="فرم ورود به حساب کاربری به‌زودی اینجا قرار می‌گیرد."
      />
    </div>
  );
}
