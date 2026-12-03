package com.blockauth.admin;

import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Set;

import org.junit.jupiter.api.Test;

import com.blockauth.audit.AuditService;
import com.blockauth.blockchain.WalletRegistryClient;
import com.blockauth.common.JobLock;

/**
 * On a public network the event log must be read from the contract's deployment block: a read from block 0
 * spans millions of blocks and the provider refuses it, which left the guard failing on every run.
 */
class ChainRequestGuardTest {

	private final WalletRegistryClient registry = mock(WalletRegistryClient.class);
	private final ChainRequestGuard guard = new ChainRequestGuard(registry, mock(AdminActionRepository.class),
			mock(EmergencyStopService.class), mock(AuditService.class), mock(JobLock.class));

	@Test
	void firstScanStartsAtTheConfiguredBlockAndLaterScansContinueFromThere() {
		when(registry.logsFromBlock()).thenReturn(12_203_901L);
		when(registry.blockNumber()).thenReturn(12_203_910L, 12_203_915L);
		when(registry.walletsWithActivationRequests(anyLong(), anyLong())).thenReturn(Set.of());

		guard.check();
		verify(registry).walletsWithActivationRequests(12_203_901L, 12_203_910L);
		verify(registry, never()).walletsWithActivationRequests(0L, 12_203_910L);

		guard.check();
		verify(registry).walletsWithActivationRequests(12_203_905L, 12_203_915L);
	}

	@Test
	void theLastBlocksAreReadAgainSoABlockReplacedByAReorgIsNotMissed() {
		when(registry.logsFromBlock()).thenReturn(0L);
		when(registry.blockNumber()).thenReturn(100L, 100L);
		when(registry.walletsWithActivationRequests(anyLong(), anyLong())).thenReturn(Set.of());

		guard.check();
		guard.check();
		verify(registry).walletsWithActivationRequests(0L, 100L);
		verify(registry).walletsWithActivationRequests(95L, 100L);
	}

	@Test
	void locallyTheWholeChainIsStillReadFromBlockZero() {
		when(registry.logsFromBlock()).thenReturn(0L);
		when(registry.blockNumber()).thenReturn(42L);
		when(registry.walletsWithActivationRequests(anyLong(), anyLong())).thenReturn(Set.of());

		guard.check();
		verify(registry).walletsWithActivationRequests(0L, 42L);
	}

}
