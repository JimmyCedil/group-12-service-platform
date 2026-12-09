import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixture, testPassword } from "./fixture.js";

describe("account management", () => {
  let f: Awaited<ReturnType<typeof fixture>>;

  beforeEach(async () => {
    f = await fixture();
  });

  afterEach(async () => {
    await f?.cleanup();
  });

  it("requires authentication to view or update account settings", async () => {
    await request(f.app).get("/account").expect(401);
    await request(f.app)
      .patch("/account")
      .send({ first_name: "Anon" })
      .expect(401);
    await request(f.app)
      .patch("/account/password")
      .send({ current_password: testPassword, new_password: "Another-strong-password-42!" })
      .expect(401);
  });

  it("returns profile details and updates personal info and syncs technician records", async () => {
    const ownerProfile = await f.owner.get("/account").expect(200);
    expect(ownerProfile.body).toMatchObject({
      user_id: f.ownerUser.user_id,
      email: f.ownerUser.email,
      role: "owner",
      company_name: "CrewLink",
    });
    expect(ownerProfile.body).not.toHaveProperty("password_hash");

    const updatedOwner = await f.owner
      .patch("/account")
      .send({
        first_name: "Alex",
        last_name: "Owner",
        phone: "(555) 111-2222",
      })
      .expect(200);
    expect(updatedOwner.body).toMatchObject({
      first_name: "Alex",
      last_name: "Owner",
      phone: "(555) 111-2222",
    });

    const empProfile = await f.employee.get("/account").expect(200);
    expect(empProfile.body).toMatchObject({
      first_name: "Test",
      last_name: "Employee",
      phone: "123",
      role: "technician",
    });

    await f.employee
      .patch("/account")
      .send({ first_name: "", last_name: "Employee", phone: "123" })
      .expect(400);

    const updatedEmp = await f.employee
      .patch("/account")
      .send({
        first_name: "Jordan",
        last_name: "Field",
        phone: "(555) 999-0000",
      })
      .expect(200);
    expect(updatedEmp.body).toMatchObject({
      first_name: "Jordan",
      last_name: "Field",
      phone: "(555) 999-0000",
    });

    const teamList = await f.owner.get("/employees").expect(200);
    expect(teamList.body).toContainEqual(
      expect.objectContaining({
        user_id: f.employeeUser.user_id,
        first_name: "Jordan",
        last_name: "Field",
        phone: "(555) 999-0000",
      }),
    );
  });

  it("verifies current password before changing email and rejects duplicates", async () => {
    await f.owner
      .patch("/account")
      .send({ email: "new-owner@test.example" })
      .expect(400);

    await f.owner
      .patch("/account")
      .send({ email: "new-owner@test.example", current_password: "wrong-password" })
      .expect(401);

    await f.owner
      .patch("/account")
      .send({ email: f.employeeUser.email, current_password: testPassword })
      .expect(409);

    const updated = await f.owner
      .patch("/account")
      .send({ email: "  New-Owner@test.example ", current_password: testPassword })
      .expect(200);
    expect(updated.body.email).toBe("new-owner@test.example");

    await request(f.app)
      .post("/auth/login")
      .send({ email: "new-owner@test.example", password: testPassword })
      .expect(200);
  });

  it("updates password, revokes other sessions, and keeps current session active", async () => {
    const secondSession = request.agent(f.app);
    await secondSession
      .post("/auth/login")
      .send({ email: f.ownerUser.email, password: testPassword })
      .expect(200);

    await f.owner
      .patch("/account/password")
      .send({ current_password: "wrong", new_password: "New-strong-password-42!" })
      .expect(401);

    await f.owner
      .patch("/account/password")
      .send({ current_password: testPassword, new_password: "short" })
      .expect(400);

    await f.owner
      .patch("/account/password")
      .send({
        current_password: testPassword,
        new_password: "New-strong-password-42!",
      })
      .expect(200);

    // Current session stays signed in; other session is revoked.
    await f.owner.get("/account").expect(200);
    await secondSession.get("/account").expect(401);

    await request(f.app)
      .post("/auth/login")
      .send({ email: f.ownerUser.email, password: testPassword })
      .expect(401);
    await request(f.app)
      .post("/auth/login")
      .send({ email: f.ownerUser.email, password: "New-strong-password-42!" })
      .expect(200);
  });

  it("serves dashboard, account, and help UI views", async () => {
    const html = await request(f.app).get("/").expect(200);
    expect(html.text).toContain('id="dashboard-section"');
    expect(html.text).toContain('id="account-section"');
    expect(html.text).toContain('id="help-section"');
  });
});
