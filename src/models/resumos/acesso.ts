export type TeclaPressionada = { control: boolean; shift: boolean; key: string };
export type AtalhoResumos = 'liberar' | 'revelarChave';

// Ctrl+Shift+I e, em seguida, A (até 1,5 s depois): libera a tela "Resumos para IA". Qualquer outra tecla com Ctrl+Shift reinicia.
export class SequenciaSecreta {
  private iniciadaEm: number | null = null;
  constructor(private readonly agora: () => number = Date.now, private readonly janelaMs = 1500) {}
  // Devolve true só na tecla que completa a sequência.
  tecla(tecla: TeclaPressionada): boolean {
    if (!tecla.control || !tecla.shift) { this.iniciadaEm = null; return false; }
    const letra = tecla.key.toLowerCase();
    if (letra === 'i') { this.iniciadaEm = this.agora(); return false; }
    const completou = letra === 'a' && this.iniciadaEm !== null && this.agora() - this.iniciadaEm <= this.janelaMs;
    this.iniciadaEm = null;
    return completou;
  }
}
