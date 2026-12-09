import { ImageResponse } from "next/og";

export const alt = "IAgnóstico — treinamento de raciocínio clínico";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          alignItems: "center",
          background: "linear-gradient(135deg, #f6fff0 0%, #ffffff 52%, #e7fbd9 100%)",
          color: "#102c48",
          display: "flex",
          height: "100%",
          padding: "76px 88px",
          position: "relative",
          width: "100%",
        }}
      >
        <div
          style={{
            background: "#06cf00",
            borderRadius: "999px",
            bottom: "-220px",
            height: "560px",
            position: "absolute",
            right: "-130px",
            width: "560px",
          }}
        />
        <div style={{ display: "flex", flexDirection: "column", maxWidth: "800px" }}>
          <div style={{ color: "#06cf00", display: "flex", fontSize: 44, fontWeight: 800, letterSpacing: "-1px" }}>
            IAgnóstico
          </div>
          <div style={{ display: "flex", fontSize: 82, fontWeight: 800, letterSpacing: "-4px", lineHeight: 1.02, marginTop: 34 }}>
            Treine raciocínio clínico todos os dias.
          </div>
          <div style={{ color: "#4a5e72", display: "flex", fontSize: 30, lineHeight: 1.35, marginTop: 30 }}>
            Casos clínicos, pacientes simulados por IA e feedback para estudantes de medicina.
          </div>
        </div>
      </div>
    ),
    size,
  );
}

