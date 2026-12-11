import { describe, expect, it } from "vitest";
import { backupRequestBody, readBackupText } from "./backupFile";

describe("archivo de respaldo", () => {
  it("lo que se comprime para enviar se vuelve a leer igual", async () => {
    const value = { confirm: "MERGE_MASTER", payload: { products: Array.from({ length: 500 }, (_, i) => ({ id: `p${i}`, name: "Jabón de cuaba" })) } };
    const { body, headers } = await backupRequestBody(value);
    expect(headers["Content-Type"]).toBe("application/gzip");
    const blob = body as Blob;
    expect(blob.size).toBeLessThan(JSON.stringify(value).length / 5);
    expect(JSON.parse(await readBackupText(blob))).toEqual(value);
  });

  it("los respaldos .json de antes se siguen leyendo", async () => {
    const text = JSON.stringify({ organization: { id: "o1", name: "Pulpería" } }, null, 2);
    expect(await readBackupText(new Blob([text]))).toBe(text);
  });
});
