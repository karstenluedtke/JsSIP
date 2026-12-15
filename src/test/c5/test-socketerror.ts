// C5: socketerror. When a REGISTER cannot be sent because the transport is
// down, 'registrationFailed' and 'unregistered' carry the error the socket
// reported when it disconnected.

import type { Socket } from '../../Socket';
import type { UnRegisteredEvent } from '../../UA';
import RegistrarSocket from '../include/RegistrarSocket';
import { stopUA, untilDisconnected, untilRegistered } from '../include/ua';
import { settle, startedUA } from './include/peers';

import '../include/common';

/**
 * A UA registered through a socket that has just failed with the given error.
 */
async function registeredThenDisconnected(): Promise<{
	socket: RegistrarSocket;
	ua: Awaited<ReturnType<typeof startedUA>>;
}> {
	const socket = new RegistrarSocket();
	const ua = await startedUA(socket, {
		register: true,
		// Long enough for the test to act before the transport reconnects.
		connection_recovery_min_interval: 10,
	});

	await untilRegistered(ua);

	const disconnected = untilDisconnected(ua);

	// The handler the transport installed on the socket.
	(socket as Socket).ondisconnect(true, 1006, 'connection lost');
	await disconnected;

	return { socket, ua };
}

describe('C5: the socket error in registration events', () => {
	test("a REGISTER that cannot be sent reports it in 'registrationFailed'", async () => {
		const { ua } = await registeredThenDisconnected();

		const failed: Promise<UnRegisteredEvent> = new Promise(resolve => {
			ua.on('registrationFailed', resolve);
		});

		ua.register();

		const event = await failed;

		await stopUA(ua);

		expect(event.cause).toBe('Connection Error');
		expect(event.socketerror).toEqual({
			error: true,
			code: 1006,
			reason: 'connection lost',
		});
	});

	test("an unREGISTER the socket fails under reports it in 'unregistered'", async () => {
		const socket = new RegistrarSocket();
		const ua = await startedUA(socket, {
			register: true,
			connection_recovery_min_interval: 10,
		});

		await untilRegistered(ua);

		const events: UnRegisteredEvent[] = [];

		ua.on('unregistered', event => events.push(event));

		// The un-REGISTER goes out, and the socket fails before the answer.
		socket.answering = false;
		ua.unregister();

		await settle();

		// The handler the transport installed on the socket.
		(socket as Socket).ondisconnect(true, 1006, 'connection lost');

		await settle();
		await stopUA(ua);

		expect(events[0]?.cause).toBe('Connection Error');
		expect(events[0]?.socketerror).toEqual({
			error: true,
			code: 1006,
			reason: 'connection lost',
		});
	});
});
