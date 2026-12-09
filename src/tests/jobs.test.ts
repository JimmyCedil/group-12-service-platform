import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { customerData, fixture, jobFixture, testPassword } from "./fixture.js";
describe("authorized jobs", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  let jobs: Awaited<ReturnType<typeof jobFixture>>;
  beforeEach(async () => {
    f = await fixture();
    jobs = await jobFixture(f);
  });
  afterEach(async () => {
    await f?.cleanup();
  });
  it("requires login for reads and writes", async () => {
    await request(f.app).get("/jobs").expect(401);
    await request(f.app).post("/jobs").send(jobs.data).expect(401);
  });
  it("lets owners create persistent jobs, but blocks employees", async () => {
    const created = await f.owner.post("/jobs").send(jobs.data).expect(201);
    expect(created.body.status).toBe("scheduled");
    expect(created.body.instructions).toBe("Use the side entrance");
    expect(created.body.scheduled_at).toBe("2026-11-02T19:30:00.000Z");
    const detail = await f.owner.get(`/jobs/${created.body.job_id}`).expect(200);
    expect(detail.body).toEqual(created.body);
    expect(
      await f.db
        .selectFrom("job")
        .selectAll()
        .where("job_id", "=", created.body.job_id)
        .executeTakeFirst(),
    ).toBeDefined();
    await f.employee.post("/jobs").send(jobs.data).expect(403);
  });
  it("lists all jobs for owners and assigned jobs only for employees", async () => {
    expect((await f.owner.get("/jobs").expect(200)).body).toHaveLength(2);
    const mine = await f.employee.get("/jobs").expect(200);
    expect(mine.body.map((j: { job_id: number }) => j.job_id)).toEqual([
      jobs.assigned.job_id,
    ]);
  });
  it("supports an owner-to-employee workflow and reflects progress in the owner job list", async () => {
    expect((await f.owner.get("/auth/me").expect(200)).body.user.role).toBe(
      "owner",
    );
    expect((await f.employee.get("/auth/me").expect(200)).body.user.role).toBe(
      "technician",
    );

    const customer = await f.owner
      .post("/customers")
      .send(customerData)
      .expect(201);
    const created = await f.owner
      .post("/jobs")
      .send({ ...jobs.data, customer_id: customer.body.customer_id })
      .expect(201);
    expect(created.body).toMatchObject({
      customer_id: customer.body.customer_id,
      status: "scheduled",
    });

    await f.employee.get(`/jobs/${created.body.job_id}`).expect(404);
    await f.owner
      .put(`/jobs/${created.body.job_id}/assignments`)
      .send({ technician_ids: [f.technician.technician_id] })
      .expect(204);
    expect(
      (await f.owner
        .get(`/jobs/${created.body.job_id}/assignments`)
        .expect(200)).body,
    ).toEqual([
      expect.objectContaining({
        job_id: created.body.job_id,
        technician_id: f.technician.technician_id,
      }),
    ]);

    await f.employee.get(`/jobs/${created.body.job_id}`).expect(200);
    await f.employee
      .patch(`/jobs/${created.body.job_id}`)
      .send({ status: "in_progress" })
      .expect(200);
    const completed = await f.employee
      .patch(`/jobs/${created.body.job_id}`)
      .send({ status: "completed" })
      .expect(200);
    expect(completed.body.completed_at).toBeTruthy();

    const ownerJobs = await f.owner.get("/jobs").expect(200);
    expect(ownerJobs.body).toContainEqual(
      expect.objectContaining({
        job_id: created.body.job_id,
        status: "completed",
      }),
    );
    expect(
      (await f.owner.get("/customers").expect(200)).body,
    ).toContainEqual(
      expect.objectContaining({
        customer_id: customer.body.customer_id,
        ...customerData,
      }),
    );
    await f.employee.get("/customers").expect(403);
    await f.employee.get("/technicians").expect(403);
    await f.employee.get("/services").expect(403);
  });
  it("blocks guessed IDs for reads and updates", async () => {
    await f.employee.get(`/jobs/${jobs.other.job_id}`).expect(404);
    await f.employee
      .patch(`/jobs/${jobs.other.job_id}`)
      .send({ status: "completed" })
      .expect(404);
    const stored = await f.db
      .selectFrom("job")
      .select("status")
      .where("job_id", "=", jobs.other.job_id)
      .executeTakeFirstOrThrow();
    expect(stored.status).toBe("requested");
  });
  it("lets employees update progress on an assigned job", async () => {
    await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "in_progress" })
      .expect(200);
    const completed = await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "completed" })
      .expect(200);
    expect(completed.body.completed_at).toBeTruthy();
  });
  it("persists employee status updates from scheduled to in_progress to completed and reflects in owner view", async () => {
    const initialDetail = await f.employee
      .get(`/jobs/${jobs.assigned.job_id}`)
      .expect(200);
    expect(initialDetail.body.status).toBe("scheduled");

    const inProgress = await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "in_progress" })
      .expect(200);
    expect(inProgress.body.status).toBe("in_progress");

    const dbInProgress = await f.db
      .selectFrom("job")
      .select(["status", "completed_at"])
      .where("job_id", "=", jobs.assigned.job_id)
      .executeTakeFirstOrThrow();
    expect(dbInProgress.status).toBe("in_progress");
    expect(dbInProgress.completed_at).toBeNull();

    const ownerList = await f.owner.get("/jobs").expect(200);
    const ownerJob = ownerList.body.find(
      (j: { job_id: number }) => j.job_id === jobs.assigned.job_id,
    );
    expect(ownerJob.status).toBe("in_progress");

    const ownerDetail = await f.owner
      .get(`/jobs/${jobs.assigned.job_id}`)
      .expect(200);
    expect(ownerDetail.body.status).toBe("in_progress");

    const completed = await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "completed" })
      .expect(200);
    expect(completed.body.status).toBe("completed");
    expect(completed.body.completed_at).toBeTruthy();

    const dbCompleted = await f.db
      .selectFrom("job")
      .select(["status", "completed_at"])
      .where("job_id", "=", jobs.assigned.job_id)
      .executeTakeFirstOrThrow();
    expect(dbCompleted.status).toBe("completed");
    expect(dbCompleted.completed_at).toBeTruthy();

    const ownerFinalDetail = await f.owner
      .get(`/jobs/${jobs.assigned.job_id}`)
      .expect(200);
    expect(ownerFinalDetail.body.status).toBe("completed");
  });
  it("lets owners reschedule jobs without changing other details and persists the new time for assigned employees", async () => {
    const newSchedule = "2026-12-10T09:45:00-05:00";
    const updated = await f.owner
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ scheduled_at: newSchedule })
      .expect(200);
    expect(updated.body).toMatchObject({
      job_id: jobs.assigned.job_id,
      customer_id: jobs.assigned.customer_id,
      service_id: jobs.assigned.service_id,
      title: jobs.assigned.title,
      description: jobs.assigned.description,
      status: jobs.assigned.status,
      instructions: jobs.assigned.instructions,
      service_street: jobs.assigned.service_street,
      service_city: jobs.assigned.service_city,
      service_state: jobs.assigned.service_state,
      service_zip_code: jobs.assigned.service_zip_code,
      scheduled_at: "2026-12-10T14:45:00.000Z",
    });

    const saved = await f.db
      .selectFrom("job")
      .select("scheduled_at")
      .where("job_id", "=", jobs.assigned.job_id)
      .executeTakeFirstOrThrow();
    expect(saved.scheduled_at?.toISOString()).toBe("2026-12-10T14:45:00.000Z");
    expect(
      (await f.owner.get(`/jobs/${jobs.assigned.job_id}`).expect(200)).body
        .scheduled_at,
    ).toBe("2026-12-10T14:45:00.000Z");
    expect(
      (await f.employee.get(`/jobs/${jobs.assigned.job_id}`).expect(200)).body
        .scheduled_at,
    ).toBe("2026-12-10T14:45:00.000Z");
    expect(
      (await f.employee.get("/jobs").expect(200)).body,
    ).toContainEqual(
      expect.objectContaining({
        job_id: jobs.assigned.job_id,
        scheduled_at: "2026-12-10T14:45:00.000Z",
      }),
    );
  });
  it("rejects employee rescheduling and invalid schedule values without changing the saved time", async () => {
    await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ scheduled_at: "2026-12-10T14:45:00Z" })
      .expect(403);
    for (const scheduled_at of [
      "invalid",
      "2026-02-30T10:00:00Z",
      "2026-11-02T25:00:00Z",
      "2026-11-02T10:00:00",
    ]) {
      await f.owner
        .patch(`/jobs/${jobs.assigned.job_id}`)
        .send({ scheduled_at })
        .expect(400);
    }
    const saved = await f.owner
      .get(`/jobs/${jobs.assigned.job_id}`)
      .expect(200);
    expect(saved.body.scheduled_at).toBe("2026-11-02T19:30:00.000Z");
  });
  it("rejects mass assignment and unauthorized scheduling", async () => {
    await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "completed", customer_id: 999, role: "owner" })
      .expect(400);
    await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "scheduled" })
      .expect(403);
    await f.owner
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "invalid" })
      .expect(400);
    await f.owner.get("/jobs/1abc").expect(400);
  });
  it("allows only owners to manage assignments and revokes access immediately", async () => {
    await f.employee
      .put(`/jobs/${jobs.other.job_id}/assignments`)
      .send({ technician_ids: [f.technician.technician_id] })
      .expect(403);
    await f.owner
      .put(`/jobs/${jobs.assigned.job_id}/assignments`)
      .send({ technician_ids: [] })
      .expect(204);
    await f.employee.get(`/jobs/${jobs.assigned.job_id}`).expect(404);
    await f.owner
      .put(`/jobs/${jobs.other.job_id}/assignments`)
      .send({ technician_ids: [f.technician.technician_id] })
      .expect(204);
    await f.employee.get(`/jobs/${jobs.other.job_id}`).expect(200);
  });
  it("shows a reassigned job only to the new employee", async () => {
    const replacement = request.agent(f.app);
    await replacement
      .post("/auth/login")
      .send({ email: jobs.otherUser.email, password: testPassword })
      .expect(200);

    const created = await f.owner.post("/jobs").send(jobs.data).expect(201);
    const jobId: number = created.body.job_id;
    const assignmentPath = `/jobs/${jobId}/assignments`;
    await f.owner
      .put(assignmentPath)
      .send({ technician_ids: [f.technician.technician_id] })
      .expect(204);
    expect((await f.employee.get("/jobs").expect(200)).body).toContainEqual(
      expect.objectContaining({ job_id: jobId }),
    );
    await replacement.get(`/jobs/${jobId}`).expect(404);

    await f.owner
      .put(assignmentPath)
      .send({ technician_ids: [jobs.otherTechnician.technician_id] })
      .expect(204);
    const saved = await f.owner.get(assignmentPath).expect(200);
    expect(saved.body).toEqual([
      expect.objectContaining({ technician_id: jobs.otherTechnician.technician_id }),
    ]);
    expect((await f.employee.get("/jobs").expect(200)).body).not.toContainEqual(
      expect.objectContaining({ job_id: jobId }),
    );
    expect((await replacement.get("/jobs").expect(200)).body).toContainEqual(
      expect.objectContaining({ job_id: jobId }),
    );
    await f.employee.get(`/jobs/${jobId}`).expect(404);
    await replacement.get(`/jobs/${jobId}`).expect(200);
  });
  it("rejects invalid assignments without losing existing ones", async () => {
    await f.owner
      .put(`/jobs/${jobs.assigned.job_id}/assignments`)
      .send({ technician_ids: [99999] })
      .expect(400);
    expect(
      (await f.owner.get(`/jobs/${jobs.assigned.job_id}/assignments`)).body,
    ).toHaveLength(1);
  });
  it("rejects malformed create requests and nonexistent references", async () => {
    await f.owner.post("/jobs").send({}).expect(400);
    await f.owner
      .post("/jobs")
      .send({ ...jobs.data, customer_id: 99999 })
      .expect(400);
    await f.owner
      .post("/jobs")
      .send({ ...jobs.data, title: " " })
      .expect(400);
  });
  it("rejects missing fields, invalid dates and invalid instructions without saving", async () => {
    for (const field of ["customer_id", "service_id", "title", "description", "service_street", "service_city", "service_state", "service_zip_code"]) {
      const data: Record<string, unknown> = { ...jobs.data };
      delete data[field];
      await f.owner.post("/jobs").send(data).expect(400);
    }
    for (const scheduled_at of ["invalid", "2026-02-30T10:00:00Z", "2026-11-02T25:00:00Z", "2026-11-02T10:00:00"]) {
      await f.owner.post("/jobs").send({ ...jobs.data, scheduled_at }).expect(400);
    }
    await f.owner.post("/jobs").send({ ...jobs.data, instructions: 42 }).expect(400);
    expect((await f.owner.get("/jobs")).body).toHaveLength(2);
  });

  it("creates unscheduled jobs when date and time are omitted and transitions status when scheduled or cleared", async () => {
    const { scheduled_at: _scheduledAt, ...unscheduledPayload } = jobs.data;
    void _scheduledAt;
    const created = await f.owner.post("/jobs").send(unscheduledPayload).expect(201);
    expect(created.body.status).toBe("requested");
    expect(created.body.scheduled_at).toBeNull();

    const createdNull = await f.owner
      .post("/jobs")
      .send({ ...unscheduledPayload, scheduled_at: null })
      .expect(201);
    expect(createdNull.body.status).toBe("requested");
    expect(createdNull.body.scheduled_at).toBeNull();

    const scheduled = await f.owner
      .patch(`/jobs/${created.body.job_id}`)
      .send({ scheduled_at: "2026-12-20T10:00:00-05:00" })
      .expect(200);
    expect(scheduled.body.status).toBe("scheduled");
    expect(scheduled.body.scheduled_at).toBe("2026-12-20T15:00:00.000Z");

    const cleared = await f.owner
      .put(`/jobs/${created.body.job_id}`)
      .send({ ...unscheduledPayload, scheduled_at: null })
      .expect(200);
    expect(cleared.body.status).toBe("requested");
    expect(cleared.body.scheduled_at).toBeNull();
  });
  it("lists active services only for owners and rejects inactive service creation", async () => {
    await f.db.updateTable("service").set({ is_active: false }).where("service_id", "=", jobs.data.service_id).execute();
    expect((await f.owner.get("/services").expect(200)).body).toEqual([]);
    await f.employee.get("/services").expect(403);
    await request(f.app).get("/services").expect(401);
    await f.owner.post("/jobs").send(jobs.data).expect(400);
  });
  it("allows optional instructions and controls the initial status", async () => {
    const { instructions: _instructions, ...data } = jobs.data;
    void _instructions;
    const result = await f.owner.post("/jobs").send({ ...data, status: "completed" }).expect(201);
    expect(result.body.instructions).toBe("");
    expect(result.body.status).toBe("scheduled");
  });
  it("filters jobs by status when status query parameter is provided", async () => {
    const scheduled = await f.owner.get("/jobs?status=scheduled").expect(200);
    expect(scheduled.body.every((j: { status: string }) => j.status === "scheduled")).toBe(true);
    expect(scheduled.body.length).toBeGreaterThan(0);
    const inProgress = await f.owner.get("/jobs?status=in_progress").expect(200);
    expect(inProgress.body.every((j: { status: string }) => j.status === "in_progress")).toBe(true);
    expect(inProgress.body).toHaveLength(0);
  });
    it("allows owners and assigned employees to reopen completed jobs while blocking unassigned employees", async () => {
    const otherEmployee = request.agent(f.app);
    await otherEmployee
      .post("/auth/login")
      .send({ email: jobs.otherUser.email, password: testPassword })
      .expect(200);

    await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "in_progress" })
      .expect(200);

    await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "completed" })
      .expect(200);

    await otherEmployee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "in_progress" })
      .expect(404);

    const employeeReopened = await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "in_progress" })
      .expect(200);

    expect(employeeReopened.body.status).toBe("in_progress");
    expect(employeeReopened.body.completed_at).toBeNull();

    await f.employee
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "completed" })
      .expect(200);

    const ownerReopened = await f.owner
      .patch(`/jobs/${jobs.assigned.job_id}`)
      .send({ status: "in_progress" })
      .expect(200);

    expect(ownerReopened.body.status).toBe("in_progress");
    expect(ownerReopened.body.completed_at).toBeNull();

    const employeeJob = await f.employee
      .get(`/jobs/${jobs.assigned.job_id}`)
      .expect(200);

    expect(employeeJob.body.status).toBe("in_progress");
  });

  it("lets owners edit and delete jobs while blocking employees", async () => {
    const editedPayload = {
      ...jobs.data,
      title: "Updated Boiler Check",
      description: "Inspect and bleed radiators",
      service_street: "450 Elm Ave",
      service_city: "Cambridge",
      service_state: "MA",
      service_zip_code: "02139",
      scheduled_at: "2026-12-15T15:30:00-05:00",
      instructions: "Call on arrival",
    };

    await f.employee
      .put(`/jobs/${jobs.assigned.job_id}`)
      .send(editedPayload)
      .expect(403);

    const updated = await f.owner
      .put(`/jobs/${jobs.assigned.job_id}`)
      .send(editedPayload)
      .expect(200);

    expect(updated.body).toMatchObject({
      job_id: jobs.assigned.job_id,
      title: "Updated Boiler Check",
      description: "Inspect and bleed radiators",
      service_street: "450 Elm Ave",
      service_city: "Cambridge",
      service_state: "MA",
      service_zip_code: "02139",
      instructions: "Call on arrival",
      status: "scheduled",
    });

    // Existing assignments remain intact after editing job details.
    const assignments = await f.owner
      .get(`/jobs/${jobs.assigned.job_id}/assignments`)
      .expect(200);
    expect(assignments.body).toHaveLength(1);

    await f.owner.put("/jobs/999999").send(editedPayload).expect(404);
    await f.owner
      .put(`/jobs/${jobs.assigned.job_id}`)
      .send({ ...editedPayload, title: " " })
      .expect(400);

    await f.employee.delete(`/jobs/${jobs.assigned.job_id}`).send({}).expect(403);
    await f.owner.delete(`/jobs/${jobs.assigned.job_id}`).send({}).expect(204);
    await f.owner.get(`/jobs/${jobs.assigned.job_id}`).expect(404);
    await f.owner.delete(`/jobs/${jobs.assigned.job_id}`).send({}).expect(404);
  });

  it("checks address-suggest permissions and short query handling", async () => {
    await f.employee.get("/address-suggest?q=123+Main").expect(403);
    const shortRes = await f.owner.get("/address-suggest?q=12").expect(200);
    expect(shortRes.body).toEqual([]);
  });

  it("requires sign-in for address-verify and rejects incomplete or nonexistent addresses", async () => {
    await request(f.app).get("/address-verify?street=12+Main+St&city=Boston&state=MA").expect(401);
    const missing = await f.employee.get("/address-verify?street=12+Main+St").expect(200);
    expect(missing.body).toEqual({ valid: false });
  });

  it("normalizes US address suggestions, preserves typed house numbers, and falls back when Nominatim fails", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("nominatim.openstreetmap.org")) {
        return new Response("Rate limited", { status: 429 });
      }
      if (url.includes("photon.komoot.io")) {
        expect(url).toContain("bbox=");
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [2.35, 48.85] },
                properties: { countrycode: "FR", street: "Rue Principale", city: "Paris" },
              },
              {
                geometry: { coordinates: [-71.05, 42.36] },
                properties: {
                  countrycode: "US",
                  street: "Main Street",
                  city: "Boston",
                  state: "Massachusetts",
                  postcode: "02108",
                },
              },
              {
                geometry: { coordinates: [-71.05, 42.36] },
                properties: {
                  countrycode: "US",
                  street: "Main Street",
                  city: "Boston",
                  state: "Massachusetts",
                  postcode: "02108",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error("Unexpected fetch URL: " + url);
    }) as typeof fetch;

    try {
      const res = await f.owner.get("/address-suggest?q=123+Main+St").expect(200);
      expect(res.body).toEqual([
        {
          label: "123 Main Street, Boston, MA, 02108",
          street: "123 Main Street",
          city: "Boston",
          state: "MA",
          zip_code: "02108",
        },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("uses GOOGLE_MAPS_API_KEY for Places autocomplete and Geocoding verification when configured", async () => {
    const originalFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_API_KEY;
    process.env.GOOGLE_MAPS_API_KEY = "test-google-key";
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://places.googleapis.com/v1/places:autocomplete") {
        expect((init?.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("test-google-key");
        return new Response(
          JSON.stringify({
            suggestions: [{ placePrediction: { placeId: "place_123" } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "https://places.googleapis.com/v1/places/place_123") {
        return new Response(
          JSON.stringify({
            formattedAddress: "1600 Pennsylvania Avenue NW, Washington, DC 20500, USA",
            location: { latitude: 38.8977, longitude: -77.0365 },
            addressComponents: [
              { longText: "1600", shortText: "1600", types: ["street_number"] },
              { longText: "Pennsylvania Avenue NW", shortText: "Pennsylvania Ave NW", types: ["route"] },
              { longText: "Washington", shortText: "Washington", types: ["locality"] },
              { longText: "District of Columbia", shortText: "DC", types: ["administrative_area_level_1"] },
              { longText: "20500", shortText: "20500", types: ["postal_code"] },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.startsWith("https://maps.googleapis.com/maps/api/geocode/json")) {
        expect(url).toContain("key=test-google-key");
        return new Response(
          JSON.stringify({
            status: "OK",
            results: [
              {
                formatted_address: "1600 Pennsylvania Avenue NW, Washington, DC 20500, USA",
                geometry: { location: { lat: 38.8977, lng: -77.0365 } },
                address_components: [
                  { long_name: "1600", short_name: "1600", types: ["street_number"] },
                  { long_name: "Pennsylvania Avenue NW", short_name: "Pennsylvania Ave NW", types: ["route"] },
                  { long_name: "Washington", short_name: "Washington", types: ["locality"] },
                  { long_name: "District of Columbia", short_name: "DC", types: ["administrative_area_level_1"] },
                  { long_name: "20500", short_name: "20500", types: ["postal_code"] },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error("Unexpected fetch URL: " + url);
    }) as typeof fetch;

    try {
      const suggestRes = await f.owner.get("/address-suggest?q=1600+Penn").expect(200);
      expect(suggestRes.body).toEqual([
        {
          label: "1600 Pennsylvania Avenue NW, Washington, DC, 20500",
          street: "1600 Pennsylvania Avenue NW",
          city: "Washington",
          state: "DC",
          zip_code: "20500",
        },
      ]);

      const verifyRes = await f.employee
        .get("/address-verify?street=1600+Pennsylvania+Ave+NW&city=Washington&state=DC&zip_code=20500")
        .expect(200);
      expect(verifyRes.body).toEqual({
        valid: true,
        query: "1600 Pennsylvania Avenue NW, Washington, DC, 20500",
      });
    } finally {
      globalThis.fetch = originalFetch;
      if (prevKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
      else process.env.GOOGLE_MAPS_API_KEY = prevKey;
    }
  });
});
