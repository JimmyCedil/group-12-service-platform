import express from "express";
import type { Express, ErrorRequestHandler } from "express";
import { fileURLToPath } from "node:url";
import type { Kysely } from "kysely";
import type { Database } from "./db/types.js";
import { createPersistentCustomersRouter } from "./routes/persistentCustomers.js";
import { createAuthorizedJobsRouter } from "./routes/authorizedJobs.js";
import { createAccountRouter } from "./routes/account.js";
import {
  createAdministratorRouter,
  createEmployeeRouter,
} from "./routes/team.js";
import {
  authentication,
  createAuthRouter,
  ownerOrEmployee,
  ownerOrAdministrator,
  ownerOnly,
  sameOrigin,
} from "./auth/index.js";

export function createApp(db: Kysely<Database>): Express {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-src https://maps.google.com https://www.google.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    });
    next();
  });
  app.use(express.json({ limit: "16kb" }));
  app.get("/health", (_req, res) =>
    res.json({ status: "ok", message: "Service platform API is running" }),
  );
  app.use(sameOrigin);
  app.use("/auth", createAuthRouter(db));
  const signedIn = authentication(db);
  app.use(["/employees", "/administrators", "/account"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use("/account", signedIn, createAccountRouter(db));
  app.use(
    "/employees",
    signedIn,
    ownerOrAdministrator,
    createEmployeeRouter(db),
  );
  app.use(
    "/administrators",
    signedIn,
    ownerOnly,
    createAdministratorRouter(db),
  );
  app.use(["/customers", "/jobs", "/technicians", "/services", "/address-suggest", "/address-verify"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(
    "/customers",
    signedIn,
    ownerOnly,
    createPersistentCustomersRouter(db),
  );
  app.use(
    "/jobs",
    signedIn,
    ownerOrEmployee,
    createAuthorizedJobsRouter(db),
  );
  app.get("/services", signedIn, ownerOnly, async (_req, res) =>
    res.json(await db.selectFrom("service").where("workspace_id", "=", res.locals.user.workspace_id).select(["service_id", "name", "description"]).where("is_active", "=", true).orderBy("name").execute()),
  );
  app.post("/services", signedIn, ownerOnly, async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res
        .status(400)
        .json({ error: "Request body must be a JSON object" });
    }
    const { name, description, base_price } = body as Record<string, unknown>;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof description !== "string" ||
      !description.trim()
    ) {
      return res.status(400).json({
        error: "name and description must be non-empty strings",
      });
    }
    const priceStr =
      typeof base_price === "number"
        ? base_price.toFixed(2)
        : typeof base_price === "string"
          ? base_price.trim()
          : "";
    const parsedPrice = Number(priceStr);
    if (
      !priceStr ||
      Number.isNaN(parsedPrice) ||
      parsedPrice < 0 ||
      !/^\d+(\.\d{1,2})?$/.test(priceStr)
    ) {
      return res.status(400).json({
        error: "base_price must be a valid non-negative amount (e.g. 75.00)",
      });
    }

    const service = await db
      .insertInto("service")
      .values({
        workspace_id: res.locals.user.workspace_id,
        name: name.trim(),
        description: description.trim(),
        base_price: parsedPrice.toFixed(2),
        is_active: true,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    return res.status(201).json(service);
  });
  app.get("/technicians", signedIn, ownerOnly, async (_req, res) =>
    res.json(await db.selectFrom("technician").where("workspace_id", "=", res.locals.user.workspace_id).selectAll().execute()),
  );
  type NominatimRow = {
    lat?: string;
    lon?: string;
    display_name?: string;
    address?: Record<string, string | undefined>;
  };

  async function searchNominatim(query: string, limit: number): Promise<NominatimRow[]> {
    try {
      const url = new URL("https://nominatim.openstreetmap.org/search");
      url.searchParams.set("format", "jsonv2");
      url.searchParams.set("addressdetails", "1");
      url.searchParams.set("countrycodes", "us");
      url.searchParams.set("limit", String(limit));
      url.searchParams.set("q", query);
      const upstream = await fetch(url, {
        headers: {
          "User-Agent":
            "CrewLinkServicePlatform/1.0 (+https://github.com/JimmyCedil/group-12-service-platform)",
          Accept: "application/json",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: AbortSignal.timeout(4000),
      });
      if (!upstream.ok) return [];
      const rows = (await upstream.json()) as NominatimRow[];
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  }

  async function searchPhoton(query: string, limit: number): Promise<NominatimRow[]> {
    try {
      const url = new URL("https://photon.komoot.io/api/");
      url.searchParams.set("q", query);
      url.searchParams.set("lang", "en");
      // Restrict to US bounding box so global matches don't crowd out US results.
      url.searchParams.set("bbox", "-179.15,18.91,-66.95,71.44");
      url.searchParams.set("limit", String(Math.max(limit * 3, 15)));
      const upstream = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(4000),
      });
      if (!upstream.ok) return [];
      const data = (await upstream.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: Record<string, string | undefined>;
        }>;
      };
      if (!Array.isArray(data.features)) return [];
      return data.features
        .filter((f) => (f.properties?.countrycode ?? "").toUpperCase() === "US")
        .slice(0, limit)
        .map((f) => {
          const props = f.properties ?? {};
          const coords = f.geometry?.coordinates;
          return {
            lon: coords ? String(coords[0]) : undefined,
            lat: coords ? String(coords[1]) : undefined,
            display_name: [props.name, props.housenumber, props.street, props.city, props.state, props.postcode]
              .filter(Boolean)
              .join(", "),
            address: {
              house_number: props.housenumber,
              road: props.street || props.name,
              city:
                props.city ||
                props.town ||
                props.village ||
                props.locality ||
                props.county,
              state: props.state,
              postcode: props.postcode,
            },
          };
        });
    } catch {
      return [];
    }
  }

  type GoogleAddressComponent = {
    long_name?: string;
    short_name?: string;
    longText?: string;
    shortText?: string;
    types?: string[];
  };

  function googleRowFromComponents(
    components: GoogleAddressComponent[] | undefined,
    formattedAddress: string | undefined,
    lat: number | undefined,
    lon: number | undefined,
  ): NominatimRow | null {
    if (!Array.isArray(components) || !components.length) return null;
    const pick = (type: string, short = false): string | undefined => {
      const match = components.find((c) => c.types?.includes(type));
      if (!match) return undefined;
      return short
        ? match.shortText || match.short_name || match.longText || match.long_name
        : match.longText || match.long_name || match.shortText || match.short_name;
    };
    const city =
      pick("locality") ||
      pick("sublocality") ||
      pick("sublocality_level_1") ||
      pick("postal_town") ||
      pick("administrative_area_level_3");
    return {
      lat: Number.isFinite(lat) ? String(lat) : undefined,
      lon: Number.isFinite(lon) ? String(lon) : undefined,
      display_name: formattedAddress,
      address: {
        house_number: pick("street_number"),
        road: pick("route"),
        city,
        state: pick("administrative_area_level_1", true),
        postcode: pick("postal_code", true),
      },
    };
  }

  async function searchGoogleGeocode(
    query: string,
    limit: number,
    apiKey: string,
  ): Promise<NominatimRow[]> {
    try {
      const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
      url.searchParams.set("address", query);
      url.searchParams.set("components", "country:US");
      url.searchParams.set("key", apiKey);
      const upstream = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(4000),
      });
      if (!upstream.ok) return [];
      const data = (await upstream.json()) as {
        status?: string;
        results?: Array<{
          formatted_address?: string;
          geometry?: { location?: { lat?: number; lng?: number } };
          address_components?: GoogleAddressComponent[];
        }>;
      };
      if (data.status !== "OK" || !Array.isArray(data.results)) return [];
      return data.results
        .slice(0, limit)
        .map((r) =>
          googleRowFromComponents(
            r.address_components,
            r.formatted_address,
            r.geometry?.location?.lat,
            r.geometry?.location?.lng,
          ),
        )
        .filter((row): row is NominatimRow => row !== null);
    } catch {
      return [];
    }
  }

  async function searchGooglePlacesNew(
    query: string,
    limit: number,
    apiKey: string,
  ): Promise<NominatimRow[]> {
    try {
      const acRes = await fetch(
        "https://places.googleapis.com/v1/places:autocomplete",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": apiKey,
            "X-Goog-FieldMask": "suggestions.placePrediction.placeId",
          },
          body: JSON.stringify({
            input: query,
            includedRegionCodes: ["us"],
            languageCode: "en",
          }),
          signal: AbortSignal.timeout(4000),
        },
      );
      if (!acRes.ok) return [];
      const acData = (await acRes.json()) as {
        suggestions?: Array<{ placePrediction?: { placeId?: string } }>;
      };
      const placeIds = (acData.suggestions ?? [])
        .map((s) => s.placePrediction?.placeId)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .slice(0, limit);
      if (!placeIds.length) return [];

      const rows = await Promise.all(
        placeIds.map(async (placeId) => {
          try {
            const detailRes = await fetch(
              `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
              {
                headers: {
                  "X-Goog-Api-Key": apiKey,
                  "X-Goog-FieldMask": "addressComponents,formattedAddress,location",
                },
                signal: AbortSignal.timeout(4000),
              },
            );
            if (!detailRes.ok) return null;
            const detail = (await detailRes.json()) as {
              formattedAddress?: string;
              location?: { latitude?: number; longitude?: number };
              addressComponents?: GoogleAddressComponent[];
            };
            return googleRowFromComponents(
              detail.addressComponents,
              detail.formattedAddress,
              detail.location?.latitude,
              detail.location?.longitude,
            );
          } catch {
            return null;
          }
        }),
      );
      return rows.filter((row): row is NominatimRow => row !== null);
    } catch {
      return [];
    }
  }

  async function searchGoogleLegacyPlaces(
    query: string,
    limit: number,
    apiKey: string,
  ): Promise<NominatimRow[]> {
    try {
      const acUrl = new URL(
        "https://maps.googleapis.com/maps/api/place/autocomplete/json",
      );
      acUrl.searchParams.set("input", query);
      acUrl.searchParams.set("components", "country:us");
      acUrl.searchParams.set("types", "address");
      acUrl.searchParams.set("key", apiKey);
      const acRes = await fetch(acUrl, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(4000),
      });
      if (!acRes.ok) return [];
      const acData = (await acRes.json()) as {
        status?: string;
        predictions?: Array<{ place_id?: string }>;
      };
      if (acData.status !== "OK" || !Array.isArray(acData.predictions)) return [];
      const placeIds = acData.predictions
        .map((p) => p.place_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .slice(0, limit);
      if (!placeIds.length) return [];

      const rows = await Promise.all(
        placeIds.map(async (placeId) => {
          try {
            const detailUrl = new URL(
              "https://maps.googleapis.com/maps/api/place/details/json",
            );
            detailUrl.searchParams.set("place_id", placeId);
            detailUrl.searchParams.set(
              "fields",
              "address_components,formatted_address,geometry",
            );
            detailUrl.searchParams.set("key", apiKey);
            const detailRes = await fetch(detailUrl, {
              headers: { Accept: "application/json" },
              signal: AbortSignal.timeout(4000),
            });
            if (!detailRes.ok) return null;
            const detailData = (await detailRes.json()) as {
              status?: string;
              result?: {
                formatted_address?: string;
                geometry?: { location?: { lat?: number; lng?: number } };
                address_components?: GoogleAddressComponent[];
              };
            };
            if (detailData.status !== "OK" || !detailData.result) return null;
            return googleRowFromComponents(
              detailData.result.address_components,
              detailData.result.formatted_address,
              detailData.result.geometry?.location?.lat,
              detailData.result.geometry?.location?.lng,
            );
          } catch {
            return null;
          }
        }),
      );
      return rows.filter((row): row is NominatimRow => row !== null);
    } catch {
      return [];
    }
  }

  async function searchCensus(query: string): Promise<NominatimRow[]> {
    try {
      const url = new URL(
        "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress",
      );
      url.searchParams.set("address", query);
      url.searchParams.set("benchmark", "Public_AR_Current");
      url.searchParams.set("format", "json");
      const upstream = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(4000),
      });
      if (!upstream.ok) return [];
      const data = (await upstream.json()) as {
        result?: {
          addressMatches?: Array<{
            matchedAddress?: string;
            coordinates?: { x?: number; y?: number };
            addressComponents?: Record<string, string | undefined>;
          }>;
        };
      };
      const matches = data.result?.addressMatches;
      if (!Array.isArray(matches)) return [];
      return matches.map((m) => {
        const comp = m.addressComponents ?? {};
        const road = [
          comp.preDirection,
          comp.preQualifier,
          comp.preType,
          comp.streetName,
          comp.suffixType,
          comp.suffixDirection,
        ]
          .filter(Boolean)
          .join(" ")
          .trim();
        return {
          lat: m.coordinates?.y !== undefined ? String(m.coordinates.y) : undefined,
          lon: m.coordinates?.x !== undefined ? String(m.coordinates.x) : undefined,
          display_name: m.matchedAddress,
          address: {
            house_number: comp.fromAddress,
            road,
            city: comp.city,
            state: comp.state,
            postcode: comp.zip,
          },
        };
      });
    } catch {
      return [];
    }
  }

  async function searchGeocode(
    query: string,
    limit: number,
    options: { mode?: "suggest" | "verify" } = {},
  ): Promise<NominatimRow[]> {
    const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
    if (apiKey) {
      if (options.mode === "suggest") {
        const placesNew = await searchGooglePlacesNew(query, limit, apiKey);
        if (placesNew.length) return placesNew;
        const [legacyPlaces, googleGeocode] = await Promise.all([
          searchGoogleLegacyPlaces(query, limit, apiKey),
          searchGoogleGeocode(query, limit, apiKey),
        ]);
        const googleRows = [...legacyPlaces, ...googleGeocode];
        if (googleRows.length) return googleRows;
      } else {
        const googleRows = await searchGoogleGeocode(query, limit, apiKey);
        if (googleRows.length) return googleRows;
      }
    }

    const fallbackTasks: Promise<NominatimRow[]>[] = [
      searchPhoton(query, limit),
      searchNominatim(query, limit),
    ];
    if (options.mode === "verify") {
      fallbackTasks.push(searchCensus(query));
    }
    const results = await Promise.all(fallbackTasks);
    return results.flat();
  }

  const STREET_NOISE = new Set([
    "st", "street", "ave", "avenue", "rd", "road", "dr", "drive",
    "blvd", "boulevard", "ln", "lane", "ct", "court", "pl", "place",
    "way", "pkwy", "parkway", "cir", "circle", "ter", "terrace",
    "apt", "suite", "ste", "unit",
  ]);

  const US_STATE_BY_NAME: Record<string, string> = {
    alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
    colorado: "CO", connecticut: "CT", delaware: "DE", "district of columbia": "DC",
    florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL",
    indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA",
    maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
    mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
    "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
    "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK",
    oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
    "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
    virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
  };

  function normalizeStateAbbr(value: string): string {
    const trimmed = value.trim().toLowerCase();
    if (/^[a-z]{2}$/.test(trimmed)) return trimmed.toUpperCase();
    return US_STATE_BY_NAME[trimmed] ?? trimmed.toUpperCase();
  }

  function isAccurateAddressMatch(
    row: NominatimRow,
    street: string,
    city: string,
    state: string,
    zipCode: string,
  ): boolean {
    const lat = Number(row.lat);
    const lon = Number(row.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;

    const addr = row.address ?? {};
    const road = (addr.road || addr.pedestrian || addr.residential || "").toLowerCase();
    if (!road) return false;

    const rawWords = street
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    const sigWords = rawWords.filter((w) => !STREET_NOISE.has(w) && !/^\d+$/.test(w));
    const wordsToCheck = sigWords.length
      ? sigWords
      : rawWords.filter((w) => !/^\d+$/.test(w));
    if (!wordsToCheck.length || !wordsToCheck.some((w) => road.includes(w))) {
      return false;
    }

    const inputHouseNum = street.trim().match(/\b(\d+)\b/)?.[1];
    if (inputHouseNum && addr.house_number) {
      const resultNum = addr.house_number.trim().match(/^(\d+)/)?.[1];
      if (resultNum && resultNum !== inputHouseNum) {
        return false;
      }
    }

    const isoState = addr["ISO3166-2-lvl4"];
    const resultState =
      isoState && isoState.startsWith("US-")
        ? isoState.slice(3).toUpperCase()
        : normalizeStateAbbr(addr.state ?? "");
    const inputState = normalizeStateAbbr(state);
    const stateMatches = Boolean(inputState && resultState && inputState === resultState);

    const inputZip5 = zipCode.trim().slice(0, 5);
    const resultZip5 = (addr.postcode ?? "").trim().slice(0, 5);
    const zipMatches = Boolean(inputZip5 && resultZip5 && inputZip5 === resultZip5);

    if (!stateMatches && !zipMatches) return false;

    const resultCity = (
      addr.city ||
      addr.town ||
      addr.village ||
      addr.hamlet ||
      addr.municipality ||
      ""
    ).toLowerCase();
    const inputCity = city.trim().toLowerCase();
    if (!zipMatches && resultCity && inputCity && !resultCity.includes(inputCity) && !inputCity.includes(resultCity)) {
      return false;
    }

    return true;
  }

  app.get("/address-suggest", signedIn, ownerOnly, async (req, res) => {
    const rawQuery = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (rawQuery.length < 3 || rawQuery.length > 200) {
      return res.json([]);
    }
    const typedHouseNum = rawQuery.match(/^(\d+[A-Za-z]?)\s+/)?.[1];
    const rows = await searchGeocode(rawQuery, 6, { mode: "suggest" });
    const seen = new Set<string>();
    const suggestions = rows
      .map((row) => {
        const addr = row.address ?? {};
        const road = (addr.road || addr.pedestrian || addr.residential || "").trim();
        const houseNum = (addr.house_number || "").trim() || (road ? typedHouseNum || "" : "");
        const street = [houseNum, road].filter(Boolean).join(" ").trim();
        const city = (
          addr.city ||
          addr.town ||
          addr.village ||
          addr.hamlet ||
          addr.municipality ||
          ""
        ).trim();
        const isoState = addr["ISO3166-2-lvl4"];
        const state =
          isoState && isoState.startsWith("US-")
            ? isoState.slice(3)
            : addr.state
              ? normalizeStateAbbr(addr.state)
              : "";
        const zip_code = (addr.postcode ?? "").split("-")[0].trim();
        const label =
          [street, city, state, zip_code].filter(Boolean).join(", ") ||
          (row.display_name ?? "");
        return { label, street, city, state, zip_code };
      })
      .filter((item) => {
        if (!item.label || (!item.street && !item.city)) return false;
        const key = item.label.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 6);
    return res.json(suggestions);
  });

  app.get("/address-verify", signedIn, async (req, res) => {
    const street = typeof req.query.street === "string" ? req.query.street.trim() : "";
    const city = typeof req.query.city === "string" ? req.query.city.trim() : "";
    const state = typeof req.query.state === "string" ? req.query.state.trim() : "";
    const zipCode = typeof req.query.zip_code === "string" ? req.query.zip_code.trim() : "";

    if (!street || !city || !state || street.length > 200 || city.length > 100 || state.length > 50 || zipCode.length > 20) {
      return res.json({ valid: false });
    }

    const candidateStreets = [street];
    const extractedStreet = street.match(/\b(\d+\s+[A-Za-z0-9].*)$/)?.[1]?.trim();
    if (extractedStreet && extractedStreet.toLowerCase() !== street.toLowerCase()) {
      candidateStreets.push(extractedStreet);
    }

    for (const candidateStreet of candidateStreets) {
      const query = [candidateStreet, city, state, zipCode].filter(Boolean).join(", ");
      const rows = await searchGeocode(query, 4, { mode: "verify" });
      const matched = rows.find((row) =>
        isAccurateAddressMatch(row, candidateStreet, city, state, zipCode),
      );
      if (matched) {
        const addr = matched.address ?? {};
        const verifiedStreet = [addr.house_number, addr.road].filter(Boolean).join(" ").trim() || candidateStreet;
        const verifiedQuery = [verifiedStreet, city, state, zipCode].filter(Boolean).join(", ");
        return res.json({ valid: true, query: verifiedQuery });
      }
    }
    return res.json({ valid: false });
  });
  app.use(express.static(fileURLToPath(new URL("../public", import.meta.url))));
  app.use((_req, res) => {
    res.status(404).json({ error: "Not found" });
  });
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    void _next;
    if (error instanceof SyntaxError && "body" in error) {
      res.status(400).json({ error: "Invalid JSON" });
      return;
    }
    console.error("Request failed", error);
    res.status(500).json({ error: "Something went wrong. Please try again" });
  };
  app.use(errors);
  return app;
}
