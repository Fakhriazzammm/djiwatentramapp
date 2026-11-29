import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

/** Foto asli harus baru diambil: berkas lebih tua dari ini dianggap dari galeri dan ditolak. */
const MAX_FILE_AGE_MS = 3 * 60 * 1000;

function stampToDataUrl(source: CanvasImageSource, srcWidth: number, srcHeight: number, stamp: string) {
	const scale = Math.min(1, 1280 / srcWidth);
	const width = Math.round(srcWidth * scale);
	const height = Math.round(srcHeight * scale);
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("canvas");
	ctx.drawImage(source, 0, 0, width, height);
	const barHeight = Math.max(34, Math.round(height * 0.06));
	ctx.fillStyle = "rgba(0,0,0,0.62)";
	ctx.fillRect(0, height - barHeight, width, barHeight);
	ctx.fillStyle = "#fff";
	ctx.font = `600 ${Math.round(barHeight * 0.45)}px -apple-system, system-ui, sans-serif`;
	ctx.textBaseline = "middle";
	ctx.fillText(stamp, Math.round(barHeight * 0.4), height - barHeight / 2, width - barHeight * 0.8);
	return canvas.toDataURL("image/jpeg", 0.82);
}

/**
 * Bukti tunai diambil dengan kamera DI DALAM halaman (getUserMedia). Dulu memakai aplikasi kamera HP
 * (input capture), tetapi di Android browser sering ditutup sistem saat kamera terbuka sehingga halaman
 * dimuat ulang, foto hilang, dan hitungan uang ter-reset. Kamera bawaan HP tetap tersedia sebagai cadangan
 * bila izin kamera ditolak/tidak didukung. Galeri tidak bisa dipakai: berkas lama ditolak.
 */
export function CashProofCamera({ open, stampText, onClose, onCapture }: { open: boolean; stampText: string; onClose: () => void; onCapture: (dataUrl: string) => void }) {
	const inputRef = useRef<HTMLInputElement | null>(null);
	const videoRef = useRef<HTMLVideoElement | null>(null);
	const streamRef = useRef<MediaStream | null>(null);
	const stampRef = useRef(stampText);
	stampRef.current = stampText;
	const [state, setState] = useState<"starting" | "live" | "fallback">("starting");

	const stop = useCallback(() => {
		streamRef.current?.getTracks().forEach((track) => track.stop());
		streamRef.current = null;
	}, []);

	useEffect(() => {
		if (!open) { stop(); return; }
		let cancelled = false;
		setState("starting");
		(async () => {
			try {
				if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
				const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
				if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
				streamRef.current = stream;
				const video = videoRef.current;
				if (video) { video.srcObject = stream; await video.play().catch(() => undefined); }
				setState("live");
			} catch {
				if (!cancelled) setState("fallback");
			}
		})();
		return () => { cancelled = true; stop(); };
	}, [open, stop]);

	const close = () => { stop(); onClose(); };

	const shoot = () => {
		const video = videoRef.current;
		if (!video || !video.videoWidth) { toast.error("Kamera belum siap. Tunggu sebentar."); return; }
		try {
			const dataUrl = stampToDataUrl(video, video.videoWidth, video.videoHeight, stampRef.current);
			navigator.vibrate?.(12);
			stop();
			onCapture(dataUrl);
		} catch {
			toast.error("Foto tidak bisa diproses. Coba ambil ulang.");
		}
	};

	const handleFile = async (file: File | undefined) => {
		if (!file) return;
		if (!file.type.startsWith("image/")) { toast.error("Berkas harus berupa foto dari kamera."); return; }
		if (file.lastModified && Date.now() - file.lastModified > MAX_FILE_AGE_MS) {
			toast.error("Foto ditolak: bukan foto baru. Ambil foto langsung memakai kamera, bukan dari galeri.");
			return;
		}
		try {
			const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
			const dataUrl = stampToDataUrl(bitmap, bitmap.width, bitmap.height, stampRef.current);
			bitmap.close?.();
			navigator.vibrate?.(12);
			stop();
			onCapture(dataUrl);
		} catch {
			toast.error("Foto tidak bisa diproses. Coba ambil ulang.");
		}
	};

	if (!open || typeof document === "undefined") return null;
	return createPortal(
		<div className="fixed inset-0 z-[2147483000] flex flex-col bg-black text-white" style={{ pointerEvents: "auto" }} role="dialog" aria-modal="true" aria-label="Foto bukti tunai">
			<div className="relative flex-1 overflow-hidden">
				<video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-cover" />
				{state === "starting" ? <p className="absolute inset-0 flex items-center justify-center text-sm">Membuka kamera…</p> : null}
				{state === "fallback" ? (
					<div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
						<p className="text-base font-bold">Kamera di aplikasi tidak bisa dibuka</p>
						<p className="text-sm opacity-80">Izinkan akses kamera di pengaturan browser, atau pakai kamera HP.</p>
						<button type="button" onClick={() => { if (inputRef.current) { inputRef.current.value = ""; inputRef.current.click(); } }} className="mt-2 min-h-12 rounded-full bg-white px-6 font-bold text-black">Pakai kamera HP</button>
					</div>
				) : null}
				<p className="absolute left-0 right-0 top-0 bg-black/50 px-4 py-3 text-center text-[13px]">Susun semua uang tunai dalam satu frame</p>
			</div>
			<div className="flex items-center justify-between gap-3 px-6 pb-[max(env(safe-area-inset-bottom),20px)] pt-4">
				<button type="button" onClick={close} className="min-h-12 min-w-[88px] rounded-full bg-white/15 px-4 font-bold">Batal</button>
				<button type="button" onClick={shoot} disabled={state !== "live"} aria-label="Ambil foto" className="h-[72px] w-[72px] rounded-full border-4 border-white bg-white/90 disabled:opacity-40" />
				<span className="min-w-[88px]" />
			</div>
			<input ref={inputRef} type="file" accept="image/*" capture="environment" hidden aria-label="Foto bukti tunai dari kamera HP" onChange={(event) => void handleFile(event.target.files?.[0])} />
		</div>,
		document.body,
	);
}
