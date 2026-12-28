// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TeamPanel } from "./TeamPanel";

const queries = vi.hoisted(() => ({
  inviteOrganisationMember: vi.fn(),
}));

const orgState = vi.hoisted(() => ({
  currentOrganisation: {
    id: "10000000-0000-4000-8000-000000000001",
    name: "Acme Security",
    slug: "acme-security",
    is_personal: false,
    created_by: "11111111-1111-4111-8111-111111111111",
  },
}));

vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "11111111-1111-4111-8111-111111111111", email: "ada@example.test" },
  }),
}));

vi.mock("./OrganisationProvider", () => ({
  useOrganisation: () => ({
    currentOrgId: orgState.currentOrganisation.id,
    currentOrganisation: orgState.currentOrganisation,
    currentMembership: {
      org_id: orgState.currentOrganisation.id,
      user_id: "11111111-1111-4111-8111-111111111111",
      role: "owner",
      status: "active",
    },
  }),
}));

vi.mock("../../lib/queries/organisations", () => ({
  inviteOrganisationMember: queries.inviteOrganisationMember,
  listOrganisationMembers: vi.fn().mockResolvedValue([
    {
      org_id: orgState.currentOrganisation.id,
      user_id: "11111111-1111-4111-8111-111111111111",
      role: "owner",
      status: "active",
    },
  ]),
  setMemberRole: vi.fn(),
  setMemberStatus: vi.fn(),
  transferOwnership: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  orgState.currentOrganisation = {
    id: "10000000-0000-4000-8000-000000000001",
    name: "Acme Security",
    slug: "acme-security",
    is_personal: false,
    created_by: "11111111-1111-4111-8111-111111111111",
  };
});

describe("TeamPanel invitations", () => {
  it("invites a colleague into a shared organisation", async () => {
    queries.inviteOrganisationMember.mockResolvedValue({
      status: "invited",
      user_id: "22222222-2222-4222-8222-222222222222",
      email: "grace@example.test",
      role: "developer",
      invitation_sent: true,
    });
    render(<TeamPanel />);

    fireEvent.change(screen.getByPlaceholderText("teammate@example.com"), {
      target: { value: "grace@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Invite member" }));

    await waitFor(() =>
      expect(queries.inviteOrganisationMember).toHaveBeenCalledWith(
        orgState.currentOrganisation.id,
        { email: "grace@example.test", role: "developer" },
      ),
    );
    expect(
      await screen.findByText(/Invitation email sent to grace@example.test/),
    ).toBeTruthy();
  });

  it("explains that personal workspaces are single-user", async () => {
    orgState.currentOrganisation = {
      ...orgState.currentOrganisation,
      name: "Personal workspace",
      is_personal: true,
    };
    render(<TeamPanel />);

    expect(screen.queryByRole("button", { name: "Invite member" })).toBeNull();
    expect(screen.getByText(/single-user workspace/)).toBeTruthy();
  });
});
