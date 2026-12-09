import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { customerData, fixture, jobFixture, testPassword } from "./fixture.js";

describe("business workspaces", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); });
  afterEach(async () => { await f?.cleanup(); });

  it("creates an isolated business and rejects cross-workspace access and references", async () => {
    const oldJobs = await jobFixture(f);
    const account = { email: "new-owner@test.example", password: testPassword, business_name: "New Business" };
    const owner = request.agent(f.app);
    await owner.post("/auth/register").send({ ...account, role: "technician", workspace_id: 1 }).expect(201);
    await owner.post("/auth/register").send(account).expect(409);
    const login = await owner.post("/auth/login").send(account).expect(200);
    expect(login.body.user.role).toBe("owner");

    for (const path of ["/jobs", "/customers", "/services", "/technicians"]) {
      expect((await owner.get(path).expect(200)).body).toEqual([]);
    }
    const oldJobPath = `/jobs/${oldJobs.assigned.job_id}`;
    await owner.get(oldJobPath).expect(404);
    await owner.put(oldJobPath).send(oldJobs.data).expect(404);
    await owner.patch(oldJobPath).send({ status: "completed" }).expect(404);
    await owner.delete(oldJobPath).send({}).expect(404);
    await owner.get(oldJobPath + "/assignments").expect(404);
    await owner.put(oldJobPath + "/assignments").send({ technician_ids: [] }).expect(404);
    const oldCustomerPath = `/customers/${oldJobs.data.customer_id}`;
    await owner.get(oldCustomerPath).expect(404);
    await owner.put(oldCustomerPath).send(customerData).expect(404);
    await owner.post("/jobs").send(oldJobs.data).expect(400);
    const newCustomer = await owner.post("/customers").send(customerData).expect(201);
    const newService = await owner.post("/services")
      .send({ name: "New service", description: "New business service", base_price: 100 })
      .expect(201);
    await owner.post("/jobs").send({
      ...oldJobs.data, customer_id: newCustomer.body.customer_id,
    }).expect(400);
    const newJob = await owner.post("/jobs").send({
      ...oldJobs.data, customer_id: newCustomer.body.customer_id, service_id: newService.body.service_id,
    }).expect(201);
    await owner.put(`/jobs/${newJob.body.job_id}/assignments`)
      .send({ technician_ids: [f.technician.technician_id] }).expect(400);
    await f.owner.get(`/jobs/${newJob.body.job_id}`).expect(404);
    await f.owner.get(oldJobPath).expect(200);
  });

  it("binds a single-use invitation to the employee email and issuing business", async () => {
    const email = "invited@test.example";
    await request(f.app).post("/auth/invites").send({ email }).expect(401);
    await f.employee.post("/auth/invites").send({ email }).expect(403);
    const invite = await f.owner.post("/auth/invites").send({ email }).expect(201);
    const registration = {
      email, password: testPassword, first_name: "New", last_name: "Employee",
      phone: "555-0100", invite_token: invite.body.token, role: "owner",
    };
    await request(f.app).post("/auth/register").send({ ...registration, email: "wrong@test.example" }).expect(400);
    const attempts = await Promise.all([
      request(f.app).post("/auth/register").send(registration),
      request(f.app).post("/auth/register").send(registration),
    ]);
    expect(attempts.map((response) => response.status).sort()).toEqual([201, 400]);

    const employee = request.agent(f.app);
    const login = await employee.post("/auth/login").send(registration).expect(200);
    expect(login.body.user.role).toBe("technician");
    await employee.get("/customers").expect(403);
    const jobs = await jobFixture(f);
    const directory = await f.owner.get("/technicians").expect(200);
    const technician = directory.body.find((item: { user_id: number }) => item.user_id === login.body.user.user_id);
    expect(technician).toBeDefined();
    await f.owner.put(`/jobs/${jobs.other.job_id}/assignments`)
      .send({ technician_ids: [technician.technician_id] }).expect(204);
    await employee.get(`/jobs/${jobs.assigned.job_id}`).expect(404);
    await employee.patch(`/jobs/${jobs.other.job_id}`).send({ status: "completed" }).expect(200);
  });
});
