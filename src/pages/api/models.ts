import type { NextApiRequest, NextApiResponse } from "next";

type ModelsQuery = {
  baseUrl?: string;
  apiKey?: string;
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { baseUrl, apiKey } = req.query as unknown as ModelsQuery;

  if (!baseUrl || typeof baseUrl !== "string") {
    return res.status(400).json({ error: "baseUrl is required" });
  }

  const url = `${baseUrl.replace(/\/+$/, "")}/models`;

  try {
    const response = await fetch(url, {
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
    });

    if (!response.ok) {
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = undefined;
      }
      return res.status(response.status).json({
        error:
          body && typeof body === "object" && "error" in body
            ? (body as { error?: unknown }).error
            : "Upstream error",
      });
    }

    const data = await response.json();
    const models = Array.isArray(data?.data)
      ? data.data
          .map((m: { id?: string }) => m.id)
          .filter((id: string | undefined): id is string => typeof id === "string")
      : [];

    return res.status(200).json({ models });
  } catch (error) {
    return res.status(502).json({
      error: error instanceof Error ? error.message : "Failed to fetch models",
    });
  }
}
