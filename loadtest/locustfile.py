from locust import HttpUser, task, between

class HotelGuest(HttpUser):
    wait_time = between(1, 3)

    @task(2)
    def home(self):
        self.client.get('/', timeout=15)

    @task(3)
    def rooms(self):
        self.client.get('/rooms', timeout=15)

    @task(3)
    def search(self):
        self.client.get('/rooms', params={'q':'101'}, name='/rooms?q=101', timeout=15)

    @task(2)
    def api_rooms(self):
        self.client.get('/api/rooms', timeout=15)

    @task(1)
    def health(self):
        self.client.get('/api/health', timeout=15)
