// Draws the Certificate of Humanity on an offscreen canvas and downloads it.

const W = 1200;
const H = 850;
const INK = "#1c3a55";
const PAPER = "#f6f1e2";

export function makeCertificate({ photo, id, seconds, score }) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);

  // double border like an old paper certificate
  ctx.strokeStyle = INK;
  ctx.lineWidth = 6;
  ctx.strokeRect(28, 28, W - 56, H - 56);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(44, 44, W - 88, H - 88);

  ctx.fillStyle = INK;
  ctx.textAlign = "center";

  ctx.font = "600 21px Georgia, serif";
  ctx.fillText("TRUSTGATE IDENTITY SERVICES · EST. 2030", W / 2, 108);

  ctx.font = "bold 58px Georgia, serif";
  ctx.fillText("CERTIFICATE OF HUMANITY", W / 2, 180);

  ctx.font = "italic 22px Georgia, serif";
  ctx.fillText("This document certifies that", W / 2, 240);

  // the assembled face, framed
  const ps = 300;
  const px = 120;
  const py = 290;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.25)";
  ctx.shadowBlur = 18;
  ctx.fillStyle = "#fff";
  ctx.fillRect(px - 12, py - 12, ps + 24, ps + 24);
  ctx.restore();
  ctx.drawImage(photo, px, py, ps, ps);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.strokeRect(px - 12, py - 12, ps + 24, ps + 24);
  ctx.font = "13px Georgia, serif";
  ctx.fillText("biometric likeness, self assembled", px + ps / 2, py + ps + 38);

  // text block to the right of the photo
  const tx = 740;
  ctx.font = "bold 34px Georgia, serif";
  ctx.fillText("THE BEARER OF THIS FACE", tx, 340);

  ctx.font = "20px Georgia, serif";
  const lines = [
    "has photographed, shredded and reassembled",
    "their own face under live observation and is,",
    "on the balance of probabilities,",
    "a living human being.",
  ];
  lines.forEach((line, i) => ctx.fillText(line, tx, 385 + i * 32));

  ctx.font = "16px 'Courier New', monospace";
  ctx.fillText(`VERIFICATION ID  ${id}`, tx, 545);
  ctx.fillText(`ASSEMBLY TIME    ${seconds.toFixed(1)}s`, tx, 572);
  ctx.fillText(`HUMANITY SCORE   ${score}%`, tx, 599);
  ctx.fillText(`ISSUED           ${new Date().toLocaleDateString()}`, tx, 626);

  drawSeal(ctx, 985, 700);

  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.font = "13px Georgia, serif";
  ctx.fillText(
    "Valid for 24 hours from issue. Humanity must be re-proven daily. Not transferable.",
    W / 2 - 60,
    768
  );
  ctx.font = "11px Georgia, serif";
  ctx.fillText(
    "This certificate does not guarantee free will.",
    W / 2 - 60,
    790
  );

  return canvas;
}

function drawSeal(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = "#8f2d2d";
  ctx.fillStyle = "#8f2d2d";

  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, 50, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.font = "bold 13px Georgia, serif";
  ctx.fillText("TRUSTGATE", 0, -14);
  ctx.font = "11px Georgia, serif";
  ctx.fillText("HUMAN", 0, 4);
  ctx.fillText("APPROVED", 0, 18);

  // the check mark
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-12, 32);
  ctx.lineTo(-4, 40);
  ctx.lineTo(14, 24);
  ctx.stroke();
  ctx.restore();
}

export function downloadCertificate(opts) {
  const canvas = makeCertificate(opts);
  const a = document.createElement("a");
  a.download = `certificate-of-humanity-${opts.id}.png`;
  a.href = canvas.toDataURL("image/png");
  a.click();
}
