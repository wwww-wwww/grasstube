defmodule GrasstubeWeb.IndexLive do
  use GrasstubeWeb, :live_view

  alias Grasstube.{ProcessRegistry, RoomAgent, Presence}
  alias GrasstubeWeb.Endpoint

  @topic "room_list"

  def render(assigns) do
    ~H"""
    <div class="list" id="room-list" phx-hook="RoomList">
      <.link :if={@current_scope.user} navigate={~p"/create-room"} class="new">New room</.link>
      <div :for={{r, users} <- @rooms} class="tile" id={"room-card-#{r.id}"}>
        <.link navigate={~p"/room/#{r.title}"} id={"room-#{r.id}"}>
          <span class="name">{r.title}</span>
        </.link>
        <span class="info">
          <span class="users">{users}</span>
          <.link navigate={~p"/room/#{r.title}/chat"} class="chat" aria-label="Chat"></.link>
          <time datetime={to_string(r.inserted_at)}>
            {Calendar.strftime(r.inserted_at, "%-d %b %Y")}
          </time>
        </span>
      </div>
      <p :if={@rooms == []} class="empty">no rooms are open</p>
    </div>
    """
  end

  def mount(_, _session, socket) do
    if connected?(socket), do: Endpoint.subscribe(@topic)

    rooms = get_rooms()

    socket =
      socket
      |> assign(rooms: rooms)

    {:ok, socket}
  end

  def get_rooms() do
    ProcessRegistry.list_rooms()
    |> Enum.map(fn id ->
      users =
        Presence.list("room:#{id}")
        |> Map.to_list()
        |> length

      {ProcessRegistry.get(id, RoomAgent), users}
    end)
    |> Enum.sort_by(fn {r, users} -> {-users, r.title} end)
  end

  def update() do
    rooms = get_rooms()
    Endpoint.broadcast(@topic, "rooms", rooms)
  end

  def handle_info(%{event: "rooms", payload: rooms}, socket) do
    {:noreply, assign(socket, rooms: rooms)}
  end
end
