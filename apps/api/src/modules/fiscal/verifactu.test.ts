import { describe, expect, test } from "bun:test";
import {
  aeatDate,
  fiscalDate,
  formatAmount,
  recordHash,
  recordTimestamp,
  registrationPayload,
  verificationUrl,
} from "./verifactu";

describe("VeriFactu records", () => {
  test("the fingerprint matches the AEAT specification's first-record example", () => {
    expect(
      recordHash({
        issuerTaxId: "89890001K",
        number: "12345678/G33",
        issueDate: "2024-01-01",
        kind: "F1",
        taxCents: 1235,
        totalCents: 12345,
        previousHash: null,
        timestamp: "2024-01-01T19:20:30+01:00",
      }),
    ).toBe("3C464DAF61ACB827C65FDA19F352A4E3BDC2C640E9E9FC4CC058073F38F12F60");
  });

  test("dates, amounts and timestamps use Spanish time and AEAT formats", () => {
    expect(formatAmount(12345)).toBe("123.45");
    expect(formatAmount(-305)).toBe("-3.05");
    expect(formatAmount(7)).toBe("0.07");
    expect(aeatDate("2026-12-06")).toBe("06-12-2026");
    // 23:30 UTC on 31 December is already 1 January in Madrid.
    expect(fiscalDate(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
    expect(recordTimestamp(new Date("2026-12-06T09:20:30.789Z"))).toBe("2026-12-06T10:20:30+01:00");
    expect(recordTimestamp(new Date("2026-07-06T09:20:30Z"))).toBe("2026-07-06T11:20:30+02:00");
  });

  test("the QR points to the AEAT checker of the chosen environment", () => {
    const fields = {
      issuerTaxId: "B12345674",
      number: "T2026-000001",
      issueDate: "2026-12-06",
      totalCents: 3025,
    };
    expect(verificationUrl("production", fields)).toBe(
      "https://www2.agenciatributaria.gob.es/wlpl/TIKE-CONT/ValidarQR?nif=B12345674&numserie=T2026-000001&fecha=06-12-2026&importe=30.25",
    );
    expect(verificationUrl("test", fields)).toStartWith("https://prewww2.aeat.es/");
  });

  test("the registration payload chains to the previous record and escapes text", () => {
    const payload = registrationPayload({
      issuerTaxId: "B12345674",
      issuerName: "Peluquería <Ana> & Co",
      number: "R2026-000001",
      issueDate: "2026-12-06",
      kind: "R5",
      taxCents: -525,
      totalCents: -3025,
      previousHash: "ABC",
      timestamp: "2026-12-06T10:20:30+01:00",
      description: "Devolución",
      recipient: null,
      breakdown: [{ taxBasisPoints: 2100, baseCents: -2500, taxCents: -525 }],
      corrects: { number: "T2026-000001", issueDate: "2026-12-05" },
      previous: { number: "T2026-000002", issueDate: "2026-12-06" },
      software: {
        name: "Citame",
        id: "CT",
        version: "1",
        vendorTaxId: "B12345674",
        vendorName: "X",
      },
    });
    expect(payload).toContain("Peluquería &lt;Ana&gt; &amp; Co");
    expect(payload).toContain("<sum1:TipoRectificativa>I</sum1:TipoRectificativa>");
    expect(payload).toContain("<sum1:Huella>ABC</sum1:Huella>");
    expect(payload).toContain("<sum1:TipoImpositivo>21.00</sum1:TipoImpositivo>");
    expect(payload).not.toContain("PrimerRegistro");
  });
});
