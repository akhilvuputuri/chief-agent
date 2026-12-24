import { z } from "zod";
/** What the helper writes in its report has no length limit (journal 263). */
const prose = z.string().min(1);
export const alignmentStart = z
  .object({
    operation: z.literal("job_alignment_start"),
    objective: z.string().min(1).max(3000),
    allSaved: z.boolean(),
    jobIds: z.array(z.string().uuid()),
    memoryKeys: z.array(z.string().min(1).max(200)).max(30),
  })
  .strict();
export const alignmentResume = z
  .object({
    operation: z.literal("job_alignment_resume"),
    scopeId: z.string().uuid(),
  })
  .strict();
export const alignmentRead = z
  .object({
    operation: z.literal("job_alignment_read"),
    scopeId: z.string().uuid(),
    jobId: z.string().uuid().nullable(),
    offset: z.number().int().min(0),
  })
  .strict();
export const alignmentInput = z
  .object({
    operation: z.literal("job_alignment_input"),
    kind: z.enum(["job", "memory"]),
    id: z.string(),
    offset: z.number().int().min(0),
  })
  .strict();
export const citation = z
  .object({
    kind: z.enum(["web", "job_snapshot"]),
    refId: z.string().uuid(),
    quote: z.string().min(1),
  })
  .strict();
const citations = z.array(citation);
const memoryEvidence = z.array(
  z.object({ key: z.string(), quote: z.string().min(1) }).strict(),
);
export const alignmentTarget = z
  .object({
    targetId: z.string().uuid(),
    status: z.enum(["complete", "partial", "blocked"]),
    summary: prose,
    identity: z
      .object({
        match: z.enum(["matched", "saved_only", "unverified", "mismatch"]),
        location: z.string(),
        level: z.string(),
        note: prose,
        evidence: citations,
      })
      .strict(),
    requirements: z.array(
      z
        .object({
          id: z.string().min(1).max(60),
          requirement: prose,
          kind: z.enum(["essential", "preferred", "inferred"]),
          evidence: citations,
          fit: z
            .object({
              status: z.enum([
                "demonstrated",
                "transferable",
                "confirmed_gap",
                "unknown",
              ]),
              explanation: prose,
              question: z.string().trim().min(1).optional(),
              memoryEvidence,
            })
            .strict(),
        })
        .strict(),
    ),
    interviews: z
      .object({
        status: z.enum(["supported", "uncertain", "not_found"]),
        searchSummary: prose,
        findings: z.array(
          z
            .object({
              id: z.string().min(1).max(60),
              claim: prose,
              scope: z.enum([
                "exact_role",
                "employer_general",
                "other_role_or_location",
                "unknown",
              ]),
              roleMatch: z.enum(["matched", "mismatch", "unknown"]),
              locationMatch: z.enum(["matched", "mismatch", "unknown"]),
              levelMatch: z.enum(["matched", "mismatch", "unknown"]),
              sourceType: z.enum(["official", "candidate_report", "other"]),
              date: z.string().nullable(),
              confidence: z.enum(["high", "medium", "low"]),
              caveat: prose,
              evidence: citations,
            })
            .strict(),
        ),
      })
      .strict(),
    preparation: z.array(
      z
        .object({
          id: z.string().min(1).max(60),
          requirementIds: z.array(z.string()),
          interviewIds: z.array(z.string()),
          priority: z.enum(["minimum", "optional"]),
          action: prose,
          why: prose,
          doneWhen: prose,
          effortEstimate: z.string().nullable(),
        })
        .strict(),
    ),
    unknowns: z.array(prose),
  })
  .strict();
export const alignmentReport = z
  .object({
    operation: z.literal("job_alignment_report"),
    targets: z.array(alignmentTarget).min(1).max(2),
  })
  .strict();
export type AlignmentTarget = z.infer<typeof alignmentTarget>;
