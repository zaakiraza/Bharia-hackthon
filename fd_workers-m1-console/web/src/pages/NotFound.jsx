import { Link } from 'react-router-dom';
import { Page } from '../components/ui.jsx';
export default function NotFound({ forbidden }) {
  return (
    <Page title={forbidden ? 'No access' : 'Page not found'}>
      <p>
        {forbidden
          ? 'Your role does not include this screen.'
          : 'There is nothing at this address.'}{' '}
        <Link to="/">Go to the dashboard</Link>
      </p>
    </Page>
  );
}
