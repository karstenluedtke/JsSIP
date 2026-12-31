// C5: reconnecting. The UA emits 'reconnecting' before each attempt to recover
// the transport, and a listener can choose another socket for it.

import type { Socket } from '../../Socket';
import { Transport, type TransportReconnectingEvent } from '../../Transport';
import RegistrarSocket from '../include/RegistrarSocket';
import { startedUA } from './include/peers';

import '../include/common';

/**
 * Counts how often it is told to connect.
 */
class CountingSocket extends RegistrarSocket {
	connects = 0;

	constructor(url = 'ws://first.example.com') {
		super();
		this.url = url;
	}

	override connect(): void {
		this.connects++;
		super.connect();
	}
}

const RECOVERY_SEC = 0.01;

const wait = (ms: number): Promise<void> =>
	new Promise(resolve => setTimeout(resolve, ms));

/**
 * Drops the connection, through the handler the transport installed.
 */
function drop(socket: Socket): void {
	socket.ondisconnect(true, 1006, 'connection lost');
}

describe("C5: 'reconnecting' of the transport", () => {
	let first: CountingSocket;
	let second: CountingSocket;
	let transport: Transport;

	const connected = (): Promise<void> =>
		new Promise(resolve => {
			transport.once('@connect', () => resolve());
		});

	beforeEach(async () => {
		first = new CountingSocket();
		second = new CountingSocket('ws://second.example.com');
		transport = new Transport(
			{ socket: first },
			{ min_interval: RECOVERY_SEC, max_interval: RECOVERY_SEC }
		);

		const up = connected();

		transport.connect();
		await up;
	});

	afterEach(() => transport.disconnect());

	test('without an override the chosen socket is used', async () => {
		const events: TransportReconnectingEvent[] = [];
		const order: string[] = [];

		transport.on('@reconnecting', event => {
			events.push(event);
			order.push('reconnecting');
		});
		transport.on('@connecting', () => order.push('connecting'));

		const up = connected();

		drop(first);
		await up;

		expect(order).toEqual(['reconnecting', 'connecting']);
		expect(events[0]).toMatchObject({ attempts: 1 });
		expect(events[0]!.socket).toBe(first);
		expect(events[0]!.previousSocket).toBe(first);
		expect(first.connects).toBe(2);
	});

	test('overrideSocket() changes the socket, for this attempt only', async () => {
		transport.once('@reconnecting', event => event.overrideSocket(second));

		let up = connected();

		drop(first);
		await up;

		expect(transport.url).toBe(second.url);
		expect(first.connects).toBe(1);
		expect(second.connects).toBe(1);

		const events: TransportReconnectingEvent[] = [];

		transport.on('@reconnecting', event => events.push(event));
		up = connected();
		drop(second);
		await up;

		expect(events[0]!.previousSocket).toBe(second);
		expect(transport.url).toBe(first.url);
	});

	test('disconnect() in a listener ends the recovery', async () => {
		const closed: Promise<void> = new Promise(resolve => {
			transport.on('@reconnecting', () => {
				transport.disconnect();
				resolve();
			});
		});

		drop(first);
		await closed;
		await wait(50);

		expect(first.connects).toBe(1);
		expect(transport.isConnected()).toBe(false);
	});

	test('overrideSocket() is refused after the event', async () => {
		let override: TransportReconnectingEvent['overrideSocket'] | undefined;

		transport.on('@reconnecting', event => {
			override = event.overrideSocket;
		});

		const up = connected();

		drop(first);
		await up;

		expect(() => override!(second)).toThrow('overrideSocket()');
		expect(transport.url).toBe(first.url);
	});

	test('overrideSocket() refuses an invalid socket', async () => {
		let thrown: unknown;

		transport.on('@reconnecting', event => {
			try {
				event.overrideSocket({} as Socket);
			} catch (error) {
				thrown = error;
			}
		});

		const up = connected();

		drop(first);
		await up;

		expect(thrown).toBeInstanceOf(TypeError);
		expect(transport.url).toBe(first.url);
	});
});

describe("C5: 'reconnecting' of the UA", () => {
	test('stop() in a listener keeps the UA stopped', async () => {
		const socket = new CountingSocket();
		const ua = await startedUA(socket, {
			connection_recovery_min_interval: 1,
			connection_recovery_max_interval: 1,
		});

		const stopped: Promise<void> = new Promise(resolve => {
			ua.on('reconnecting', () => {
				ua.stop();
				resolve();
			});
		});

		drop(socket);
		await stopped;
		await wait(50);

		expect(socket.connects).toBe(1);
		expect(ua.isConnected()).toBe(false);
	});
});
