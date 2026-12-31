import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/assistente")({
  beforeLoad: () => {
    throw redirect({ to: "/vendas", replace: true, statusCode: 301 });
  },
});
