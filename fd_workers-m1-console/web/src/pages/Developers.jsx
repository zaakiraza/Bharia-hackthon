import { useAuth } from '../lib/auth.jsx';
import { Page } from '../components/ui.jsx';
import ApiKeys from '../components/ApiKeys.jsx';
import WebhookList from '../components/WebhookList.jsx';
import EmailPrefs from '../components/EmailPrefs.jsx';

export default function Developers() {
  const { user } = useAuth();
  return (
    <Page title="API and webhooks">
      <p>
        Book shipments from your own systems with <code>POST /api/shipments</code> and an API key,
        and receive status changes by webhook.
      </p>
      <ApiKeys merchantId={user.merchant_id} />
      <WebhookList merchantId={user.merchant_id} />
      <EmailPrefs merchantId={user.merchant_id} />
    </Page>
  );
}
