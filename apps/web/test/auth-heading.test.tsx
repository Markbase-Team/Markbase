// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImgHTMLAttributes } from "react";

vi.mock("next/image", () => ({ default: (p: ImgHTMLAttributes<HTMLImageElement>) => <img alt={p.alt} /> }));

const { AuthHeading } = await import("../src/components/auth-heading");

afterEach(() => cleanup());

describe("the top of an auth screen", () => {
  it("shows the headline and the line under it", () => {
    render(<AuthHeading title="Welcome back" subtitle="Sign in" />);
    expect(screen.getByRole("heading").textContent).toBe("Welcome back");
    expect(screen.getByText("Sign in")).toBeTruthy();
  });

  it("puts who invited you above the headline", () => {
    render(<AuthHeading eyebrow="Ada invited you" title="Launch plan" subtitle="Sign in to read it" />);
    expect(screen.getByText("Ada invited you").nextElementSibling).toBe(screen.getByRole("heading"));
  });
});
