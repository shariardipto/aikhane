import { useQuery } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router";
import type { AdminMe } from "../shared/types.ts";
import { Layout } from "./components/Layout.tsx";
import { Empty, Spinner } from "./components/ui.tsx";
import { api, HttpError } from "./lib/api.ts";
import { Audit } from "./pages/Audit.tsx";
import { Dashboard } from "./pages/Dashboard.tsx";
import { Login } from "./pages/Login.tsx";
import { Logs } from "./pages/Logs.tsx";
import { ModelDetail } from "./pages/ModelDetail.tsx";
import { Models } from "./pages/Models.tsx";
import { PaymentSetup } from "./pages/PaymentSetup.tsx";
import { Payments } from "./pages/Payments.tsx";
import { Plans } from "./pages/Plans.tsx";
import { ProviderDetail } from "./pages/ProviderDetail.tsx";
import { Support } from "./pages/Support.tsx";
import { Feedback } from "./pages/Feedback.tsx";
import { Tools } from "./pages/Tools.tsx";
import { Providers } from "./pages/Providers.tsx";
import { UserDetail } from "./pages/UserDetail.tsx";
import { Users } from "./pages/Users.tsx";

export function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<AdminMe>("/api/admin/me"), retry: false, staleTime: 60_000 });

  if (me.isPending) return <Spinner label="Checking your session" />;
  if (me.error) {
    const status = me.error instanceof HttpError ? me.error.status : 0;
    if (status === 401 || status === 403) return <Login notAdmin={status === 403} />;
    return <Empty>Couldn't reach the admin API: {me.error.message}</Empty>;
  }

  return (
    <BrowserRouter>
      <Layout me={me.data}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/providers" element={<Providers />} />
          <Route path="/providers/:id" element={<ProviderDetail />} />
          <Route path="/models" element={<Models />} />
          <Route path="/models/:id" element={<ModelDetail />} />
          <Route path="/plans" element={<Plans />} />
          <Route path="/users" element={<Users />} />
          <Route path="/users/:id" element={<UserDetail />} />
          <Route path="/payments" element={<Payments />} />
          <Route path="/payments/setup" element={<PaymentSetup />} />
          <Route path="/tools" element={<Tools />} />
          <Route path="/support" element={<Support />} />
          <Route path="/feedback" element={<Feedback />} />
          <Route path="/logs" element={<Logs />} />
          <Route path="/audit" element={<Audit />} />
          <Route path="*" element={<Empty>Page not found.</Empty>} />
        </Routes>
      </Layout>
    </BrowserRouter>
  );
}
