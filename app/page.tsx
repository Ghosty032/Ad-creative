import TroopodEngine from "./components/TroopodEngine";

export default function Home() {
  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <span className="logo-icon">◆</span>
          <span className="logo-text">Troopod</span>
        </div>
        <div className="header-chip">
          <span className="chip-dot" />
          Llama 3.1 · NVIDIA NIM
        </div>
      </header>

      <main className="app-main">
        <TroopodEngine />
      </main>

      <footer className="app-footer">
        <p>
          Built for the AI PM Assignment · Powered by Llama 3.1 on NVIDIA NIM
        </p>
      </footer>
    </div>
  );
}
