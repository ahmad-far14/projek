import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './lib/session.jsx';
import CustomerApp from './customer/CustomerApp.jsx';
// Driver & admin apps are loaded on demand so customers only download the customer app.
const DriverApp = lazy(() => import('./driver/DriverApp.jsx'));
const AdminApp = lazy(() => import('./admin/AdminApp.jsx'));
const Loading = () => <div className="center-pad"><span className="spinner" /></div>;
import './styles.css';
import { loadSettings } from './lib/theme.js';

loadSettings();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <Routes>
          <Route path="/admin/*" element={<Suspense fallback={<Loading />}><AdminApp /></Suspense>} />
          <Route path="/driver/*" element={<Suspense fallback={<Loading />}><DriverApp /></Suspense>} />
          <Route path="/*" element={<CustomerApp />} />
        </Routes>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
