import { AgentCanvasUpdateCard } from "./agent-canvas-update-card";

export function AgentCanvasVersionTile({
  hideWhenUpToDate = false,
}: {
  hideWhenUpToDate?: boolean;
}) {
  return <AgentCanvasUpdateCard hideWhenUpToDate={hideWhenUpToDate} />;
}
