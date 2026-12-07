import { createContext, useContext, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider, useSession } from '../lib/session.jsx';
import Icon from '../components/Icon.jsx';
import { Logo, BrandName } from '../components/ui.jsx';
import Chat from '../components/Chat.jsx';
import Welcome from './Welcome.jsx';
import { Login, Register, ForgotPassword } from './Auth.jsx';
import Home from './Home.jsx';
import Services from './Services.jsx';
import RideBooking from './RideBooking.jsx';
import { MerchantList, MerchantDetail } from './Merchants.jsx';
import OrderPage from './OrderPage.jsx';
import Orders from './Orders.jsx';
import Pay from './Pay.jsx';
import Promo from './Promo.jsx';
import Account from './Account.jsx';
import { Pulsa, Tagihan, Tiket } from './Digital.jsx';
import Search from './Search.jsx';
import Langganan, { NewCommute, CommuteDetail } from './Langganan.jsx';
import { SafetyCheckHost, IncidentList, IncidentPage, TrackPage } from '../components/Safety.jsx';

const DEFAULT_ADDRESS = { name: 'Jl. Melati Raya No. 10', address: 'Jl. Melati Raya No. 10, Menteng, Jakarta Pusat', lat: -6.201, lng: 106.844 };
const AddressCtx = createContext(null);
function AddressProvider({ children }) {
  const [address, setAddr] = useState(() => {
    try { return JSON.parse(localStorage.getItem('projek.address')) || DEFAULT_ADDRESS; } catch { return DEFAULT_ADDRESS; }
  });
  const setAddress = (a) => { setAddr(a); localStorage.setItem('projek.address', JSON.stringify(a)); };
  return <AddressCtx.Provider value={{ address, setAddress }}>{children}</AddressCtx.Provider>;
}
export const useAddress = () => useContext(AddressCtx);

export function BottomNav() {
  const items = [['/', 'home', 'Beranda'], ['/pesanan', 'receipt', 'Pesanan'], ['/pay', 'wallet', 'ProjekPay'], ['/promo', 'tag', 'Promo'], ['/akun', 'user', 'Akun']];
  return (
    <nav className="bottom-nav">
      {items.map(([to, icon, label]) => (
        <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? 'active' : '')}>
          <Icon name={icon} size={22} /><span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

function Guard({ children }) {
  const { token, ready } = useSession();
  const loc = useLocation();
  if (!localStorage.getItem('projek.onboarded')) return <Navigate to="/welcome" replace />;
  if (!token) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (!ready) return <div className="splash"><Logo size={88} /><h1><BrandName /></h1></div>;
  return children;
}

export default function CustomerApp() {
  return (
    <SessionProvider ns="customer">
      <AddressProvider>
        <div className="app">
          <Routes>
            <Route path="/welcome" element={<Welcome />} />
            <Route path="/lacak/:token" element={<TrackPage />} />
            <Route path="/laporan" element={<Guard><IncidentList /></Guard>} />
            <Route path="/laporan/:id" element={<Guard><IncidentPage /></Guard>} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/lupa-sandi" element={<ForgotPassword />} />
            <Route path="/" element={<Guard><Home /></Guard>} />
            <Route path="/layanan" element={<Guard><Services /></Guard>} />
            <Route path="/search" element={<Guard><Search /></Guard>} />
            <Route path="/ride/:service" element={<Guard><RideBooking mode="ride" /></Guard>} />
            <Route path="/send/:service" element={<Guard><RideBooking mode="send" /></Guard>} />
            <Route path="/food" element={<Guard><MerchantList category="food" /></Guard>} />
            <Route path="/mart" element={<Guard><MerchantList category="mart" /></Guard>} />
            <Route path="/merchant/:id" element={<Guard><MerchantDetail /></Guard>} />
            <Route path="/order/:id" element={<Guard><OrderPage /></Guard>} />
            <Route path="/order/:id/chat" element={<Guard><Chat /></Guard>} />
            <Route path="/pesanan" element={<Guard><Orders /></Guard>} />
            <Route path="/pay" element={<Guard><Pay /></Guard>} />
            <Route path="/promo" element={<Guard><Promo /></Guard>} />
            <Route path="/akun" element={<Guard><Account /></Guard>} />
            <Route path="/langganan" element={<Guard><Langganan /></Guard>} />
            <Route path="/langganan/antar-jemput/baru" element={<Guard><NewCommute /></Guard>} />
            <Route path="/langganan/antar-jemput/:id" element={<Guard><CommuteDetail /></Guard>} />
            <Route path="/pulsa" element={<Guard><Pulsa /></Guard>} />
            <Route path="/tagihan" element={<Guard><Tagihan /></Guard>} />
            <Route path="/tiket" element={<Guard><Tiket /></Guard>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <SafetyCheckHost />
        </div>
      </AddressProvider>
    </SessionProvider>
  );
}
