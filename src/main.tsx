import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { DepartmentProvider } from './context/DepartmentContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import App from './App';
import 'bootstrap-icons/font/bootstrap-icons.css';
import 'react-toastify/dist/ReactToastify.css';
import { ToastContainer } from 'react-toastify';
import './index.css';

import { ToastProvider } from './components/ui/Toast';

// Tự động đính kèm JWT Authorization header & cookie phiên cho mọi request nội bộ /api/*
if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.href
        : input instanceof Request
        ? input.url
        : '';
    const isInternalApi =
      urlStr.startsWith('/api/') ||
      urlStr.startsWith(`${window.location.origin}/api/`);

    if (isInternalApi) {
      const token =
        sessionStorage.getItem('seajong_token') ||
        localStorage.getItem('seajong_token');
      const headers = new Headers(
        init?.headers || (input instanceof Request ? input.headers : undefined)
      );
      if (token && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      return originalFetch(input, {
        ...init,
        headers,
        credentials: init?.credentials || 'same-origin',
      }).then((res) => {
        if (
          res.status === 401 &&
          token &&
          !urlStr.includes('/api/auth/login') &&
          !urlStr.includes('/api/auth/me') &&
          window.location.pathname !== '/login'
        ) {
          sessionStorage.removeItem('seajong_token');
          localStorage.removeItem('seajong_token');
          window.location.href = '/login';
        }
        return res;
      });
    }
    return originalFetch(input, init);
  };
}

// Trên điện thoại (đặc biệt là iPhone/iOS Safari): khi focus vào ô nhập liệu có thể tự động zoom lớn lên,
// và khi nhập xong (nhấn nút "Xong" / blur) sẽ tự động thu phóng vừa vặn lại màn hình (scale = 1.0).
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener(
    'focusout',
    (e) => {
      if (window.innerWidth > 768) return;
      const target = e.target as HTMLElement | null;
      if (
        !target ||
        (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA' && target.tagName !== 'SELECT')
      ) {
        return;
      }
      setTimeout(() => {
        const active = document.activeElement;
        if (
          active &&
          (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')
        ) {
          return;
        }
        const viewportMeta = document.querySelector('meta[name="viewport"]');
        if (viewportMeta) {
          viewportMeta.setAttribute(
            'content',
            'width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no, viewport-fit=cover'
          );
          window.scrollTo({ left: 0, top: window.scrollY, behavior: 'instant' as ScrollBehavior });
          setTimeout(() => {
            viewportMeta.setAttribute(
              'content',
              'width=device-width, initial-scale=1.0, viewport-fit=cover'
            );
          }, 350);
        }
      }, 60);
    },
    true
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <DepartmentProvider>
            <ToastProvider>
              <App />
              <ToastContainer position="top-right" autoClose={3500} newestOnTop theme="light" />
            </ToastProvider>
          </DepartmentProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);
