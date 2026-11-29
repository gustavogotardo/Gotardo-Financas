import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '@/lib/api';
import { AccountForm } from '@/components/account-form';
import { TransactionForm } from '@/components/transaction-form';
import { AccountsSection } from '@/components/dashboard/accounts-section';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch,
}));

function lastBody(): Record<string, unknown> {
  const init = apiFetch.mock.calls.at(-1)?.[1] as RequestInit | undefined;
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

const account = {
  id: 'acc-1',
  name: 'Conta corrente',
  type: 'CHECKING',
  institution: null,
  balance: '100.00',
  creditLimit: null,
  billingDay: null,
  dueDay: null,
} as unknown as AccountRecord;

beforeEach(() => {
  apiFetch.mockReset();
  apiFetch.mockResolvedValue({});
});

describe('AccountForm: saldo inicial', () => {
  const setup = () => {
    const onDone = vi.fn().mockResolvedValue(undefined);
    render(<AccountForm onDone={onDone} onCancel={vi.fn()} />);
    return { user: userEvent.setup(), onDone };
  };

  it('vai na criação, com sinal e centavos', async () => {
    const { user, onDone } = setup();
    await user.type(screen.getByLabelText(/^Nome/), 'Nubank');
    await user.type(screen.getByLabelText(/^Saldo inicial/), '-250.75');
    await user.click(screen.getByRole('button', { name: /salvar|criar/i }));

    expect(apiFetch).toHaveBeenCalledWith(
      '/api/v1/accounts',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(lastBody()).toEqual({ name: 'Nubank', type: 'CHECKING', openingBalance: -250.75 });
    expect(onDone).toHaveBeenCalled();
  });

  it('vazio ou zero não manda o campo', async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText(/^Nome/), 'Carteira');
    await user.type(screen.getByLabelText(/^Saldo inicial/), '0');
    await user.click(screen.getByRole('button', { name: /salvar|criar/i }));
    expect(lastBody()).not.toHaveProperty('openingBalance');
  });

  it('na edição o campo não aparece e não vai no PATCH', async () => {
    render(<AccountForm account={account} onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByLabelText(/^Saldo inicial/)).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: /salvar/i }));
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/v1/accounts/acc-1',
      expect.objectContaining({ method: 'PATCH' }),
    );
    expect(lastBody()).not.toHaveProperty('openingBalance');
  });

  it('erro da API aparece no formulário', async () => {
    apiFetch.mockRejectedValueOnce(new Error('Nome já usado'));
    const { user, onDone } = setup();
    await user.type(screen.getByLabelText(/^Nome/), 'Repetida');
    await user.click(screen.getByRole('button', { name: /salvar|criar/i }));
    expect(await screen.findByText('Nome já usado')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('TransactionForm: parcelas', () => {
  const setup = () => {
    render(
      <TransactionForm
        accounts={[account]}
        categories={[]}
        incomeSources={[]}
        members={[]}
        onCreated={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
      />,
    );
    return userEvent.setup();
  };

  const fill = async (user: ReturnType<typeof userEvent.setup>, installments: string) => {
    await user.type(screen.getByLabelText(/^Descrição/), 'Geladeira');
    await user.type(screen.getByLabelText(/^Valor/), '1999.90');
    if (installments) await user.type(screen.getByLabelText(/^Número de parcelas/), installments);
    await user.click(screen.getByRole('button', { name: /salvar|criar|lançar/i }));
  };

  it('2 ou mais parcelas vão no payload, com o valor total', async () => {
    const user = setup();
    await fill(user, '10');
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/v1/transactions',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(lastBody()).toMatchObject({
      description: 'Geladeira',
      amount: 1999.9,
      installments: 10,
      accountId: 'acc-1',
      type: 'EXPENSE',
    });
  });

  it('fora de 2 a 60 o navegador barra o envio (min/max do campo)', async () => {
    const user = setup();
    await fill(user, '1');
    expect(apiFetch).not.toHaveBeenCalled();
    const field = screen.getByLabelText<HTMLInputElement>(/^Número de parcelas/);
    expect(field.validity.rangeUnderflow).toBe(true);
    await user.clear(field);
    await user.type(field, '61');
    expect(field.validity.rangeOverflow).toBe(true);
  });

  it('sem parcelas é uma transação só', async () => {
    await fill(setup(), '');
    expect(lastBody()).not.toHaveProperty('installments');
  });

  it('a data vai ao meio-dia UTC do dia escolhido', async () => {
    const user = setup();
    const date = screen.getByLabelText(/^Data/);
    await user.clear(date);
    await user.type(date, '2026-11-29');
    await fill(user, '');
    expect(lastBody().date).toBe('2026-11-29T12:00:00.000Z');
  });
});

describe('ajuste de saldo', () => {
  it('manda o saldo digitado; o mesmo saldo só fecha o formulário', async () => {
    const onReload = vi.fn().mockResolvedValue(undefined);
    render(<AccountsSection accounts={[account]} canManage onReload={onReload} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: /ajustar saldo/i }));
    const input = screen.getByLabelText(/^Saldo correto/);
    await user.clear(input);
    await user.type(input, '100');
    await user.click(screen.getByRole('button', { name: /^Ajustar$/ }));
    expect(apiFetch).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /ajustar saldo/i }));
    const again = screen.getByLabelText(/^Saldo correto/);
    await user.clear(again);
    await user.type(again, '1234.56');
    await user.click(screen.getByRole('button', { name: /^Ajustar$/ }));
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/v1/accounts/acc-1/balance-adjustment',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(lastBody()).toEqual({ balance: 1234.56 });
    expect(onReload).toHaveBeenCalled();
  });
});
