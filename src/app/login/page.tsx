import Image from "next/image";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { isShiguangEdition } from "@/lib/edition";
import { getAccount } from "@/lib/server/accounts";
import LoginForm from "./LoginForm";

export async function generateMetadata() {
  await connection();
  return {
    title: isShiguangEdition() ? "登录时光对望工作台" : "登录工作台 · KADA Studio",
  };
}

export default async function LoginPage() {
  if (await getAccount()) redirect("/");
  const shiguang = isShiguangEdition();

  return (
    <main className="grid min-h-0 flex-1 place-items-center overflow-auto bg-[var(--kada-well)] p-5">
      <section className="w-full max-w-[360px] rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] shadow-[0_12px_40px_#0005]">
        <div className="flex items-center gap-2 border-b border-[var(--kada-groove)] bg-[var(--kada-topbar)] px-5 py-3">
          {shiguang ? (
            <>
              <svg
                width={18}
                height={18}
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
                className="h-[18px] w-[18px] shrink-0"
              >
                <rect x={2.5} y={3.5} width={9} height={13} rx={1.5} stroke="#C89352" strokeWidth={1.6} />
                <rect x={8.5} y={3.5} width={9} height={13} rx={1.5} stroke="#E6C394" strokeWidth={1.6} strokeOpacity={0.85} />
              </svg>
              <span className="font-semibold tracking-[0.06em]">时光对望</span>
            </>
          ) : (
            <>
              <Image src="/icon.svg" alt="" width={18} height={18} />
              <span className="font-semibold tracking-[0.12em]">KADA</span>
            </>
          )}
        </div>
        <div className="p-5">
          <h1 className="mb-5 text-base font-semibold">
            {shiguang ? "登录时光对望工作台" : "登录工作台"}
          </h1>
          <LoginForm />
        </div>
      </section>
    </main>
  );
}
