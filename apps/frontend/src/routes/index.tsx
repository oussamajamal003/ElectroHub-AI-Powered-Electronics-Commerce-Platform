import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Routes, Route, Outlet, useLocation } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { adminQueryClient } from '@/lib/query';
import { WishlistProvider } from '@/features/wishlist/WishlistProvider';
import { AdminAuthProvider, AuthProvider } from '@/features/auth/context/AuthContext';
import { CartProvider } from '@/features/cart/CartProvider';
import { CustomerLayout } from '@/layouts/CustomerLayout';
import { AdminPageSkeleton } from '@/features/admin/shared/AdminUi';
import { AdministratorsAccessGate } from '@/pages/admin/AdministratorsAccessGate';
import { ProtectedRoute } from '@/components/layout/ProtectedRoute/ProtectedRoute';
import { ElectroHubLoader } from '@/components/ui/ElectroHubLoader/ElectroHubLoader';
import { CheckoutDraftSession } from '@/features/checkout/CheckoutDraftSession';
import { PaymentLockProvider } from '@/features/checkout/PaymentLockContext';
import { useCart } from '@/features/cart/context';
import { CustomerAccountSkeleton } from '@/features/account/AccountSkeleton';
import { DetailsSkeleton } from '@/features/orders/OrderDetailsSkeleton';
import { TrackingSkeleton } from '@/features/delivery/TrackingSkeleton';
import orderStyles from '@/features/orders/Orders.module.scss';

function CartRouteValidation() {
  const { isMutating, validateRoute } = useCart();
  const location = useLocation();
  const previousEntry = useRef(location.key);
  const pendingEntry = useRef(false);
  useEffect(() => {
    // Rapid away/back navigation can commit only the final pathname. The
    // history entry still changes, so validate that entry rather than a path delta.
    if (location.pathname === '/cart' && previousEntry.current !== location.key) pendingEntry.current = true;
    previousEntry.current = location.key;
    if (location.pathname !== '/cart' || !pendingEntry.current || isMutating) return;
    pendingEntry.current = false;
    void validateRoute();
  }, [location.pathname, location.key, isMutating, validateRoute]);
  return null;
}

const HomePage = lazy(() => import('../pages/HomePage').then(module => ({ default: module.HomePage })));
const AboutPage = lazy(() => import('../pages/AboutPage').then(module => ({ default: module.AboutPage })));
const ContactPage = lazy(() => import('../pages/ContactPage').then(module => ({ default: module.ContactPage })));
const CookiePolicy = lazy(() => import('@/features/privacy/CookiePolicy').then(module => ({ default: module.CookiePolicy })));
const NotFoundPage = lazy(() => import('../pages/NotFoundPage').then(module => ({ default: module.NotFoundPage })));
const WishlistPage = lazy(() => import('@/pages/customer/WishlistPage').then(module => ({ default: module.WishlistPage })));
const OrdersPage = lazy(() => import('@/pages/customer/OrdersPage').then(module => ({ default: module.OrdersPage })));
const AdminLayout = lazy(() => import('@/layouts/AdminLayout').then(module => ({ default: module.AdminLayout })));
const SearchPage = lazy(() => import('@/features/search/SearchPage').then(module => ({ default: module.SearchPage })));
const ProductDetailPage = lazy(() => import('../pages/customer/ProductDetailPage').then(module => ({ default: module.ProductDetailPage })));
const CartPage = lazy(() => import('../pages/customer/CartPage').then(module => ({ default: module.CartPage })));
const AccountPage = lazy(() => import('../pages/customer/AccountPage').then(module => ({ default: module.AccountPage })));
const ProfilePage = lazy(() => import('../pages/customer/ProfilePage').then(module => ({ default: module.ProfilePage })));
const CheckoutPage = lazy(() => import('@/features/checkout/CheckoutPage').then(module => ({ default: module.CheckoutPage })));
const ConfirmationPage = lazy(() => import('@/features/checkout/ConfirmationPage').then(module => ({ default: module.ConfirmationPage })));
const PaymentRetryPage = lazy(() => import('@/features/checkout/PaymentRetryPage').then(module => ({ default: module.PaymentRetryPage })));
const OrderDetailsPage = lazy(() => import('@/features/orders/OrderDetailsPage').then(module => ({ default: module.OrderDetailsPage })));
const PaymentStatusPage = lazy(() => import('@/features/checkout/PaymentStatusPage').then(module => ({ default: module.PaymentStatusPage })));
const AdminDashboardPage = lazy(() => import('@/pages/admin/AdminDashboardPage').then(module => ({ default: module.AdminDashboardPage })));
const AdminCatalogProductsPage = lazy(() => import('@/pages/admin/AdminCatalogProductsPage').then(module => ({ default: module.AdminCatalogProductsPage })));
const AdminProductFormPage = lazy(() => import('@/pages/admin/AdminProductFormPage').then(module => ({ default: module.AdminProductFormPage })));
const AdminCategoriesPage = lazy(() => import('@/pages/admin/AdminCategoriesPage').then(module => ({ default: module.AdminCategoriesPage })));
const AdminInventoryPage = lazy(() => import('@/pages/admin/AdminInventoryPage').then(module => ({ default: module.AdminInventoryPage })));
const AdminOrdersPage = lazy(() => import('@/pages/admin/AdminOrdersPage').then(module => ({ default: module.AdminOrdersPage })));
const AdminOrderDetailPage = lazy(() => import('@/pages/admin/AdminOrderDetailPage').then(module => ({ default: module.AdminOrderDetailPage })));
const AdminCustomersPage = lazy(() => import('@/pages/admin/AdminCustomersPage').then(module => ({ default: module.AdminCustomersPage })));
const AdminCustomerDetailPage = lazy(() => import('@/pages/admin/AdminCustomerDetailPage').then(module => ({ default: module.AdminCustomerDetailPage })));
const AdminNotFoundPage = lazy(() => import('@/pages/admin/AdminNotFoundPage').then(module => ({ default: module.AdminNotFoundPage })));
const AdminProductMediaPage = lazy(() => import('@/pages/admin/AdminProductMediaPage').then(module => ({ default: module.AdminProductMediaPage })));
const DeliveryTrackingPage = lazy(() => import('@/features/delivery/DeliveryTrackingPage').then(module => ({ default: module.DeliveryTrackingPage })));
const AdminDeliveriesPage = lazy(() => import('@/pages/admin/AdminDeliveriesPage').then(module => ({ default: module.AdminDeliveriesPage })));
const AdminDeliveryDetailPage = lazy(() => import('@/pages/admin/AdminDeliveryDetailPage').then(module => ({ default: module.AdminDeliveryDetailPage })));
// Task 05.2 (the admin login now carries WebAuthn/QR code: lazy, so storefront visitors never download it)
const AdminLoginPage = lazy(() => import('@/pages/admin/AdminLoginPage').then(module => ({ default: module.AdminLoginPage })));
const AdminAnalyticsPage = lazy(() => import('@/pages/admin/AdminAnalyticsPage').then(module => ({ default: module.AdminAnalyticsPage })));
const AdminRecommendationsPage = lazy(() => import('@/pages/admin/AdminRecommendationsPage').then(module => ({ default: module.AdminRecommendationsPage })));
const AdminSettingsPage = lazy(() => import('@/pages/admin/AdminSettingsPage').then(module => ({ default: module.AdminSettingsPage })));
const AdminAdministratorsPage = lazy(() => import('@/pages/admin/AdminAdministratorsPage').then(module => ({ default: module.AdminAdministratorsPage })));
const AdminProfilePage = lazy(() => import('@/pages/admin/AdminProfilePage').then(module => ({ default: module.AdminProfilePage })));
const AdminSecurityPage = lazy(() => import('@/pages/admin/AdminSecurityPage').then(module => ({ default: module.AdminSecurityPage })));
const AdminSessionsPage = lazy(() => import('@/pages/admin/AdminSessionsPage').then(module => ({ default: module.AdminSessionsPage })));
const AdminInvitePage = lazy(() => import('@/pages/admin/AdminInvitePage').then(module => ({ default: module.AdminInvitePage })));
const AdminForgotPasswordPage = lazy(() => import('@/pages/admin/AdminForgotPasswordPage').then(module => ({ default: module.AdminForgotPasswordPage })));
const AdminActivatePage = lazy(() => import('@/pages/admin/AdminActivatePage').then(module => ({ default: module.AdminActivatePage })));
const route = (content: React.ReactNode, fallback: React.ReactNode = <ElectroHubLoader page />) => <Suspense fallback={fallback}>{content}</Suspense>;
// The first matched route after a document load uses the brand loader. Once
// the app has mounted, admin client-side navigation keeps its page skeletons.
function AdminRoute({ content, fallback = <AdminPageSkeleton /> }: { content: React.ReactNode; fallback?: React.ReactNode }) {
  const [initialDocumentLoad, setInitialDocumentLoad] = useState(true);
  useEffect(() => { setInitialDocumentLoad(false); }, []);
  return <Suspense fallback={initialDocumentLoad ? <ElectroHubLoader page /> : fallback}>{content}</Suspense>;
}
const adminRoute = (content: React.ReactNode, fallback?: React.ReactNode) => <AdminRoute content={content} fallback={fallback} />;

/** Task 05.2: every /admin page reads and writes the administrator's own query cache, never the storefront's. */
function AdminQueryBoundary() { return <QueryClientProvider client={adminQueryClient}><Outlet /></QueryClientProvider>; }

export function AppRoutes() {
  return (
    <AuthProvider>
      <AdminAuthProvider queryClient={adminQueryClient}>
      <CartProvider>
      <WishlistProvider>
      <PaymentLockProvider>
      <CheckoutDraftSession />
      <CartRouteValidation />
      <Routes>
        {/* Customer Public Routes */}
        <Route element={<CustomerLayout />}>
          <Route path="/" element={route(<HomePage />)} />
          <Route path="/about" element={route(<AboutPage />)} />
          <Route path="/contact" element={route(<ContactPage />)} />
          <Route path="/cookie-policy" element={route(<CookiePolicy />)} />
          <Route path="/search" element={route(<SearchPage />)} />
          <Route path="/products" element={route(<SearchPage catalog />)} />
          <Route path="/products/:slug" element={route(<ProductDetailPage />)} />
          <Route path="/cart" element={route(<CartPage />)} />
          <Route path="/wishlist" element={route(<WishlistPage />)} />
          <Route path="/orders" element={route(<OrdersPage />)} />
          {/* Same session boundary as /orders (sign-in card for guests); ownership is enforced by the API. */}
          <Route path="/orders/:orderReference" element={route(<OrderDetailsPage />, <div className={orderStyles.page}><DetailsSkeleton /></div>)} />
          {/* Task 04.5: same session boundary; the API enforces ownership (identical 404 for other customers). */}
          <Route path="/orders/:orderReference/tracking" element={route(<DeliveryTrackingPage />, <div className={orderStyles.page}><TrackingSkeleton /></div>)} />

          <Route element={<ProtectedRoute requiredRole="CUSTOMER" redirectTo="/cart" requireVerifiedSession preserveReturnPath />}>
            <Route path="/account/payment-retry/:attemptId" element={route(<PaymentRetryPage />)} />
            <Route path="/account/payment-status/:attemptId" element={route(<PaymentStatusPage />)} />
            <Route path="/checkout" element={route(<CheckoutPage key="cart" />)} />
            <Route path="/checkout/buy-now" element={route(<CheckoutPage key="buy-now" scope="BUY_NOW" />)} />
            <Route path="/checkout/confirmation/:orderReference" element={route(<ConfirmationPage />)} />
          </Route>
          {/* Customer Protected Routes — must be logged in */}
          <Route element={<ProtectedRoute requiredRole="CUSTOMER" redirectTo="/" />}>
            <Route path="/account" element={route(<AccountPage />, <CustomerAccountSkeleton />)} />
            <Route path="/account/profile" element={route(<ProfilePage />, <CustomerAccountSkeleton variant="profile" />)} />
          </Route>
        </Route>

        <Route element={<AdminQueryBoundary />}>
        {/* Admin Public Routes */}
        <Route path="/admin/login" element={<Suspense fallback={null}><AdminLoginPage /></Suspense>} />
        {/* Task 05.2: invitation acceptance is token-bound (URL fragment) and continues into mandatory MFA enrollment. */}
        <Route path="/admin/invite" element={<Suspense fallback={null}><AdminInvitePage /></Suspense>} />
        <Route path="/admin/forgot-password" element={<Suspense fallback={null}><AdminForgotPasswordPage /></Suspense>} />
        <Route path="/admin/activate" element={<Suspense fallback={null}><AdminActivatePage /></Suspense>} />
        {/* Operator-issued seed administrator setup (shared DEV / disposable). The server refuses it in production (route not mounted). */}
        <Route path="/admin/provision" element={<Suspense fallback={null}><AdminActivatePage mode="provisioning" /></Suspense>} />

        {/* Admin Protected Routes */}
        {/* Task 05.1: deep links survive sign-in (preserveReturnPath); signing out returns to the admin login, not the storefront. */}
        <Route element={<ProtectedRoute requiredRole="ADMIN" redirectTo="/admin/login" preserveReturnPath logoutRedirectTo="/admin/login" />}>
          <Route element={route(<AdminLayout />)}>
            <Route path="/admin" element={adminRoute(<AdminDashboardPage />)} />
            <Route path="/admin/products" element={adminRoute(<AdminCatalogProductsPage />)} />
            <Route path="/admin/products/new" element={adminRoute(<AdminProductFormPage />)} />
            <Route path="/admin/products/:productId/edit" element={adminRoute(<AdminProductFormPage />)} />
            <Route path="/admin/products/:productId/media" element={adminRoute(<AdminProductMediaPage />)} />
            <Route path="/admin/categories" element={adminRoute(<AdminCategoriesPage />)} />
            <Route path="/admin/inventory" element={adminRoute(<AdminInventoryPage />)} />
            <Route path="/admin/orders" element={adminRoute(<AdminOrdersPage />)} />
            <Route path="/admin/orders/:orderReference" element={adminRoute(<AdminOrderDetailPage />)} />
            <Route path="/admin/customers" element={adminRoute(<AdminCustomersPage />)} />
            <Route path="/admin/customers/:userId" element={adminRoute(<AdminCustomerDetailPage />)} />
            <Route path="/admin/deliveries" element={adminRoute(<AdminDeliveriesPage />)} />
            <Route path="/admin/deliveries/:orderReference" element={adminRoute(<AdminDeliveryDetailPage />)} />
            <Route path="/admin/recommendations" element={adminRoute(<AdminRecommendationsPage />)} />
            <Route path="/admin/analytics" element={adminRoute(<AdminAnalyticsPage />)} />
            <Route path="/admin/settings" element={adminRoute(<AdminSettingsPage />)} />
            <Route path="/admin/settings/administrators" element={adminRoute(<AdministratorsAccessGate><AdminAdministratorsPage /></AdministratorsAccessGate>)} />
            <Route path="/admin/profile" element={adminRoute(<AdminProfilePage />, <ElectroHubLoader page />)} />
            <Route path="/admin/profile/security" element={adminRoute(<AdminSecurityPage />, <ElectroHubLoader page />)} />
            <Route path="/admin/profile/sessions" element={adminRoute(<AdminSessionsPage />, <ElectroHubLoader page />)} />
            <Route path="/admin/*" element={adminRoute(<AdminNotFoundPage />)} />
          </Route>
        </Route>

        </Route>

        {/* Fallback */}
        <Route path="*" element={route(<NotFoundPage />)} />
      </Routes>
      </PaymentLockProvider>
      </WishlistProvider>
      </CartProvider>
      </AdminAuthProvider>
    </AuthProvider>
  );
}
