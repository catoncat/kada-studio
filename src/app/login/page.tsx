import Image from "next/image";
import { redirect } from "next/navigation";
import { getAccount } from "@/lib/server/accounts";
import LoginForm from "./LoginForm";

export const metadata = { title: "登录工作台 · KADA Studio" };

export default async function LoginPage() {
  if (await getAccount()) redirect("/");

  return (
    <main className="grid min-h-0 flex-1 place-items-center overflow-auto bg-[var(--kada-well)] p-5">
      <section className="w-full max-w-[360px] rounded-[3px] border border-[var(--kada-border-strong)] bg-[var(--kada-panel)] shadow-[0_12px_40px_#0005]">
        <div className="flex items-center gap-2 border-b border-[var(--kada-groove)] bg-[var(--kada-topbar)] px-5 py-3">
          <Image src="/icon.svg" alt="" width={18} height={18} />
          <span className="font-semibold tracking-[0.12em]">KADA</span>
        </div>
        <div className="p-5">
          <h1 className="mb-5 text-base font-semibold">登录工作台</h1>
          <LoginForm />
        </div>
      </section>
    </main>
  );
}
