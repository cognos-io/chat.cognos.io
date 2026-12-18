import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';

import { describe, expect, it, vi } from 'vitest';

import { BillingService } from '@app/services/billing.service';

import { SwitchPlanModalComponent } from './switch-plan-modal.component';

describe('SwitchPlanModalComponent', () => {
  const checkoutEnabled = signal(true);
  const navigate = vi.fn().mockResolvedValue(true);

  async function render(
    open = true,
  ): Promise<ComponentFixture<SwitchPlanModalComponent>> {
    navigate.mockClear();
    await TestBed.configureTestingModule({
      imports: [SwitchPlanModalComponent],
      providers: [
        { provide: BillingService, useValue: { checkoutEnabled } },
        { provide: Router, useValue: { navigate } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(SwitchPlanModalComponent);
    fixture.componentRef.setInput('open', open);
    fixture.componentRef.setInput('currentPlan', 'personal');
    fixture.componentRef.setInput('currentInterval', 'monthly');
    fixture.detectChanges();
    return fixture;
  }

  it('hides paused copy and shows plan actions when checkout is enabled', async () => {
    checkoutEnabled.set(true);
    const fixture = await render();
    const text = fixture.nativeElement.textContent as string;
    expect(text).not.toContain('Paid checkout is not open yet.');
    const buttons = [
      ...fixture.nativeElement.querySelectorAll('cog-button button'),
    ] as HTMLButtonElement[];
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    const proBtn = buttons.find((b) => b.textContent?.includes('Pro'));
    expect(proBtn).toBeTruthy();
    proBtn?.click();
    expect(navigate).toHaveBeenCalledWith(['/pricing'], {
      queryParams: { plan: 'pro', interval: 'monthly' },
    });
  });

  it('shows paused copy and hides personal/pro actions when checkout is disabled', async () => {
    checkoutEnabled.set(false);
    const fixture = await render();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Paid checkout is not open yet.');
    const buttons = [
      ...fixture.nativeElement.querySelectorAll('cog-button button'),
    ] as HTMLButtonElement[];
    expect(buttons.some((b) => b.textContent?.includes('Pro'))).toBe(false);
  });
});
