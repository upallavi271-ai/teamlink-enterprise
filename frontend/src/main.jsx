import './utils/frameSignIn.js'; // first on purpose: a framed screen (Green Start) keeps the staff sign-in even when a client signs in in another tab
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import './styles.css';
import './theme-v2.css'; // Version 2 look: every rule starts with html[data-ui="v2"], so Version 1 is untouched
import { getUiVersion, applyUiVersion } from './utils/uiVersion.js';
import './pages/crm/crmOffline.js'; // CRM wave E: the CRM lists kept for no-signal use (only for CRM users, wiped at sign-out)
import './pwa/pwa.js'; // the phone app: app worker, install prompt, phone alerts (off in a separate company's build)
import { installStickyColumns } from './utils/stickyColumns.js';

applyUiVersion(getUiVersion()); // Version 1 (default) or the Version 2 look this browser chose, before the first paint

// Every wide table in the app: the ID + Name columns stay on screen while the rest scrolls sideways.
installStickyColumns();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
