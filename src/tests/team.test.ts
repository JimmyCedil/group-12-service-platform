import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixture, testPassword } from "./fixture.js";

const employeeInput = {
  first_name: "Jamie",
  last_name: "Rivera",
  email: "jamie@example.test",
  phone: "555-0101",
  password: "A-strong-password-42!",
};

describe("team account management", () => {
  let f: Awaited<ReturnType<typeof fixture>>;

  beforeEach(async () => {
    f = await fixture();
  });

  afterEach(async () => {
    await f?.cleanup();
  });

  it("allows owners to create employee logins", async () => {
    const created = await f.owner
      .post("/employees")
      .send(employeeInput)
      .expect(201);
    expect(created.body).toMatchObject({
      first_name: employeeInput.first_name,
      last_name: employeeInput.last_name,
      email: employeeInput.email,
      phone: employeeInput.phone,
      is_active: true,
    });
    expect(created.body).not.toHaveProperty("password_hash");

    await request(f.app)
      .post("/auth/login")
      .send({ email: employeeInput.email, password: employeeInput.password })
      .expect(200);
    expect((await f.owner.get("/employees").expect(200)).body).toHaveLength(2);
  });

  it("validates employee credentials and rejects duplicate addresses", async () => {
    await f.owner
      .post("/employees")
      .send({ ...employeeInput, password: "short" })
      .expect(400);
    await f.owner
      .post("/employees")
      .send({ ...employeeInput, email: "not-an-email" })
      .expect(400);
    await f.owner
      .post("/employees")
      .send({ ...employeeInput, email: f.employeeUser.email })
      .expect(409);
    expect((await f.owner.get("/employees").expect(200)).body).toHaveLength(1);
  });

  it("creates limited administrator logins from the owner account", async () => {
    const administrator = await f.owner
      .post("/administrators")
      .send({
        email: "admin@example.test",
        password: testPassword,
      })
      .expect(201);
    expect(administrator.body).toMatchObject({
      email: "admin@example.test",
      role: "administrator",
    });
    expect(administrator.body).not.toHaveProperty("password_hash");

    const adminSession = request.agent(f.app);
    await adminSession
      .post("/auth/login")
      .send({ email: administrator.body.email, password: testPassword })
      .expect(200);
    await adminSession.get("/employees").expect(200);
    await adminSession
      .post("/employees")
      .send(employeeInput)
      .expect(201);
    await adminSession.get("/customers").expect(403);
    await adminSession.get("/jobs").expect(403);
    await adminSession
      .post("/administrators")
      .send({ email: "another@example.test", password: testPassword })
      .expect(403);
  });

  it("deactivates employee access and revokes existing sessions", async () => {
    await f.owner
      .delete(`/employees/${f.technician.technician_id}`)
      .send({})
      .expect(204);

    const technician = await f.db
      .selectFrom("technician")
      .select(["is_active", "user_id"])
      .where("technician_id", "=", f.technician.technician_id)
      .executeTakeFirstOrThrow();
    expect(technician.is_active).toBe(false);
    expect(
      await f.db
        .selectFrom("session")
        .selectAll()
        .where("user_id", "=", technician.user_id)
        .execute(),
    ).toEqual([]);
    await f.employee.get("/auth/me").expect(401);
    await request(f.app)
      .post("/auth/login")
      .send({ email: f.employeeUser.email, password: testPassword })
      .expect(401);
    await f.owner
      .delete(`/employees/${f.technician.technician_id}`)
      .send({})
      .expect(204);
  });

  it("blocks employee access to team-management endpoints", async () => {
    await f.employee.get("/employees").expect(403);
    await f.employee.post("/employees").send(employeeInput).expect(403);
    await f.employee
      .delete(`/employees/${f.technician.technician_id}`)
      .send({})
      .expect(403);
    await request(f.app).get("/employees").expect(401);
  });
});
