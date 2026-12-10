import { GatewayError, streamResponse } from "@lovable.dev/ai-gateway";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { BASE_RULES } from "./ai.server";

const recommendationSchema = z.object({
  action: z.string().trim().min(3).max(140),
  reason: z.string().trim().min(3).max(400),
  estimated_minutes: z.number().int().min(5).max(180),
  first_step: z.string().trim().min(3).max(300),
  existing_task_id: z.string().max(64),
});

export type NextActionRecommendation = z.infer<typeof recommendationSchema>;
export type NextActionResult = {
  data: NextActionRecommendation | null;
  error: string | null;
};

function friendlyError(error: unknown): string {
  if (error instanceof GatewayError) {
    console.error("Next action AI failed", {
      code: error.code,
      httpStatus: error.httpStatus,
      outcome: error.outcome,
      ids: error.ids,
    });
    if (error.code === "rate_limited") {
      return "Muitas solicitações agora. Aguarde alguns segundos e tente novamente.";
    }
    if (error.code === "payment_required" || error.code === "permission_denied") {
      return "A IA está temporariamente indisponível. Tente novamente mais tarde.";
    }
  } else {
    console.error("Next action recommendation failed", error);
  }
  return "Não conseguimos concluir esta ação. Tente novamente.";
}

export const generateNextAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<NextActionResult> => {
    const { supabase, userId } = context;

    try {
      const [onboardingResult, goalsResult, tasksResult, activityResult] = await Promise.all([
        supabase
          .from("onboarding")
          .select(
            "main_goal,available_time,experience_level,niche,product_status,preferred_channels,monthly_goal",
          )
          .maybeSingle(),
        supabase
          .from("goals")
          .select("title,goal_type,target,current,deadline")
          .order("created_at", { ascending: false })
          .limit(5),
        supabase
          .from("tasks")
          .select("id,title,description,status,estimated_time,priority,due_date")
          .neq("status", "concluida")
          .order("created_at", { ascending: true })
          .limit(12),
        supabase
          .from("activity_history")
          .select("activity_type,description,created_at")
          .order("created_at", { ascending: false })
          .limit(6),
      ]);

      const queryError =
        onboardingResult.error ?? goalsResult.error ?? tasksResult.error ?? activityResult.error;
      if (queryError) throw queryError;

      const pendingTasks = tasksResult.data ?? [];
      const contextJson = JSON.stringify({
        perfil: onboardingResult.data,
        metas: goalsResult.data ?? [],
        tarefas_pendentes: pendingTasks,
        atividades_recentes: activityResult.data ?? [],
      });

      const stream = await streamResponse({
        model: "openai/gpt-6-astra",
        reasoning: { effort: "low" },
        instructions: `${BASE_RULES}
Você é um coach de execução. Analise somente os dados fornecidos e recomende UMA próxima ação pequena, concreta e útil para hoje.
Se uma tarefa pendente já for o melhor próximo passo, priorize essa tarefa sem criar uma duplicata e coloque o ID fornecido em existing_task_id. Caso contrário, proponha uma nova ação e use uma string vazia em existing_task_id.
A ação deve caber no tempo disponível da pessoa. Não sugira criar um plano inteiro nem apresente uma lista de opções.`,
        input: [
          {
            role: "user",
            content: `Dados atuais da pessoa:\n${contextJson}\n\nRecomende a próxima melhor ação no formato estruturado solicitado.`,
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "next_best_action",
            strict: true,
            schema: {
              type: "object",
              properties: {
                action: { type: "string", description: "Ação específica em até 140 caracteres" },
                reason: { type: "string", description: "Por que esta ação é prioritária agora" },
                estimated_minutes: { type: "integer", minimum: 5, maximum: 180 },
                first_step: { type: "string", description: "Primeiro passo simples para começar" },
                existing_task_id: {
                  type: "string",
                  description: "ID de uma tarefa pendente existente ou string vazia",
                },
              },
              required: ["action", "reason", "estimated_minutes", "first_step", "existing_task_id"],
              additionalProperties: false,
            },
          },
        },
      });

      let output = "";
      let refusal = "";
      for await (const event of stream) {
        if (event.type === "response.output_text.delta") output += event.delta;
        if (event.type === "response.refusal.delta") refusal += event.delta;
      }

      if (refusal) {
        return {
          data: null,
          error:
            "Não foi possível criar uma recomendação com estes dados. Atualize seu perfil e tente novamente.",
        };
      }

      const parsed = recommendationSchema.parse(JSON.parse(output));
      const recommendation = {
        ...parsed,
        existing_task_id: pendingTasks.some((task) => task.id === parsed.existing_task_id)
          ? parsed.existing_task_id
          : "",
      };

      await supabase.from("activity_history").insert({
        user_id: userId,
        activity_type: "recomendacao_ia",
        description: "Próxima ação personalizada criada com IA",
      });

      return { data: recommendation, error: null };
    } catch (error) {
      return { data: null, error: friendlyError(error) };
    }
  });
