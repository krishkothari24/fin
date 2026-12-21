import { BadRequestException, Injectable } from "@nestjs/common";
import { type AdvisorPreferences, defaultAdvisorPreferences } from "@fin/shared";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";

const money = z.string().regex(/^\d{1,9}(\.\d{1,2})?$/);
export const preferenceSchema = z
  .object({
    priority: z.enum(["balanced", "reserves", "investing", "debt"]),
    reserveMonths: z.number().min(0).max(36),
    monthlySavings: money,
    contribution: money,
    horizonYears: z.int().min(1).max(50),
    annualReturn: z.number().min(-50).max(50),
    singleStockLimit: z.number().min(1).max(100),
    shortTermRate: z.number().min(0).max(100).nullable(),
    longTermRate: z.number().min(0).max(100).nullable(),
    avoidLosses: z.boolean(),
    explanations: z.boolean(),
    favorites: z
      .array(
        z
          .object({ scope: z.enum(["finance", "portfolio"]), question: z.string().trim().min(1).max(600) })
          .strict(),
      )
      .max(12),
  })
  .strict();

@Injectable()
export class AdvisorMemory {
  constructor(private readonly db: PrismaService) {}
  async get(userId: string): Promise<AdvisorPreferences> {
    const row = await this.db.profile.findUnique({
      where: { id: userId },
      select: { advisorPreferences: true },
    });
    const result = preferenceSchema.partial().safeParse(row?.advisorPreferences);
    return { ...defaultAdvisorPreferences, ...(result.data ?? {}) };
  }
  async save(userId: string, input: unknown): Promise<AdvisorPreferences> {
    const parsed = preferenceSchema.safeParse(input);
    if (!parsed.success)
      throw new BadRequestException("Check the assumptions, percentages and saved questions.");
    const advisorPreferences = parsed.data;
    await this.db.profile.upsert({
      where: { id: userId },
      create: { id: userId, advisorPreferences },
      update: { advisorPreferences },
    });
    return advisorPreferences;
  }
}

export type PreferencePatch = Partial<Omit<AdvisorPreferences, "favorites">>;
// Chat can only propose explicitly stated settings. The separate authenticated
// PUT is issued by a user action in the editor, never by a model or a chat tool.
export function proposedPreferences(question: string): PreferencePatch | undefined {
  if (!/^(?:please )?(?:remember\b|set my\b|save my\b|use .* by default)/i.test(question.trim())) return;
  const q = question.toLowerCase().replaceAll(",", "");
  const patch: PreferencePatch = {};
  const months = q.match(/(\d+(?:\.\d+)?)\s*[- ]?months?\b/)?.[1];
  const years = q.match(/(\d+)\s*[- ]?years?\b/)?.[1];
  const amount = q.match(/\$\s*(\d+(?:\.\d{1,2})?)\b/)?.[1];
  const percent = q.match(/(-?\d+(?:\.\d+)?)\s*%/)?.[1];
  if (months && /reserve|emergency|cushion|buffer/.test(q)) patch.reserveMonths = +months;
  if (years && /invest|horizon|project|plan/.test(q)) patch.horizonYears = +years;
  if (amount && /contribut|invest|deposit/.test(q)) patch.contribution = amount;
  else if (amount && /save|savings|set aside/.test(q)) patch.monthlySavings = amount;
  if (percent) {
    if (/short.term/.test(q)) patch.shortTermRate = +percent;
    else if (/long.term/.test(q)) patch.longTermRate = +percent;
    else if (/limit|concentration|single stock|exposure/.test(q)) patch.singleStockLimit = +percent;
    else if (/growth|annual|return/.test(q)) patch.annualReturn = +percent;
  }
  if (/priorit|focus/.test(q)) {
    if (/debt|loan/.test(q)) patch.priority = "debt";
    else if (/emergency|reserv|cash|savings/.test(q)) patch.priority = "reserves";
    else if (/invest/.test(q)) patch.priority = "investing";
    else if (/balanced/.test(q)) patch.priority = "balanced";
  }
  if (/skip|avoid|exclude/.test(q) && /taxable losses|tax.loss|harvest/.test(q)) patch.avoidLosses = true;
  return preferenceSchema.omit({ favorites: true }).partial().safeParse(patch).data ?? {};
}
