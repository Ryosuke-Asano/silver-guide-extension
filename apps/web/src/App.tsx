import { DevPreviewPage } from "./DevPreviewPage.tsx";
import { RequesterPage } from "./RequesterPage.tsx";

export function App() {
  return window.location.pathname.startsWith("/dev/preview") ? <DevPreviewPage /> : <RequesterPage />;
}
