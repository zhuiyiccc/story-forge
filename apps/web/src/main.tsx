import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { GlobalTooltipLayer } from "./components/GlobalTooltipLayer";
import { FeedbackHost } from "./components/ui/FeedbackHost";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary fallbackTitle="Story Forge 工作台渲染遇到异常">
      <App />
      <FeedbackHost />
      <GlobalTooltipLayer />
    </ErrorBoundary>
  </StrictMode>,
);
