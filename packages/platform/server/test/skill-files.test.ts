import { describe, it, expect, vi } from "vitest";

// Reading a skill's files before their table exists: the skills API keeps
// working with "no files", while any other database error is still an error.

let answer: { data: { id: string }[] | null; error: { code?: string; message: string } | null } = { data: [], error: null };

vi.mock("../src/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => answer,
        }),
      }),
    }),
  },
}));

const { listSkillFiles } = await import("../src/db/skill-files");

describe("listSkillFiles", () => {
  it("lists the rows", async () => {
    answer = { data: [{ id: "f1" }, { id: "f2" }], error: null };
    expect((await listSkillFiles("skill_1")).map((f) => f.id)).toEqual(["f1", "f2"]);
  });

  it("reads no files when the table does not exist yet", async () => {
    answer = { data: null, error: { code: "42P01", message: 'relation "skill_files" does not exist' } };
    expect(await listSkillFiles("skill_1")).toEqual([]);
    answer = { data: null, error: { message: "Could not find the table 'public.skill_files' in the schema cache" } };
    expect(await listSkillFiles("skill_1")).toEqual([]);
  });

  it("throws any other error", async () => {
    answer = { data: null, error: { code: "42501", message: "permission denied for table skill_files" } };
    await expect(listSkillFiles("skill_1")).rejects.toMatchObject({ code: "42501" });
  });
});
